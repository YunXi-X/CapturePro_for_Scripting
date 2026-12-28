"""Train off device with NumPy. Inference and all app code are TypeScript.

python3 tools/train-cnn.py > CapturePro/cnnWeights.ts
"""
import sys
import time
import numpy as np

channels = (9, 24, 27, 9)
sizes = (3, 3, 3)
batch, side = 12, 30
input_scale, lap_scale = .15, 2.


def examples(n=4096):
    """Draw synthetic monochrome strokes. No captures or test images."""
    size = side + 12
    x = np.arange(size, dtype=np.float32)[None, None, :]
    y = x.transpose(0, 2, 1)
    pairs = []
    for _ in range(n // 64):
        def uniform(a=0., b=1.):
            return rng.uniform(a, b, (64, 1, 1)).astype('f')
        frame = np.zeros((64, size, size), 'f')
        softness = np.maximum(.04, uniform(-.6, 1.4))
        for _ in range(40):
            dx, dy = x - uniform(0, size), y - uniform(0, size)
            w, r = uniform(.55, 1.9), uniform(2, 11)
            angle = np.where(uniform() < .85, np.round(uniform()) * np.pi / 2, uniform(0, np.pi))
            u, v = np.cos(angle), np.sin(angle)
            bar = np.minimum(r - abs(u * dx + v * dy), w - abs(v * dx - u * dy))
            ring = w - abs(np.sqrt(dx * dx + dy * dy) - r)
            snap = (uniform() < .18)
            snapped = np.minimum(np.rint(r)-abs(np.rint(dx)), np.rint(w-.55)-abs(np.rint(dy)))
            bar = np.where(snap, 2*snapped + 1, bar)
            alpha = np.clip(.5 + np.where(uniform() < .1, ring, bar) / softness, 0., 1.)
            frame = np.maximum(frame, alpha)
        low = uniform(0, .14)
        high = uniform(.42, 1.25).clip(max=1.)
        clean = low + (high - low) * frame
        clean = np.where(uniform() < .5, clean, 1. - clean)
        # Include sharp examples to teach the network when to do nothing.
        k = np.arange(-5, 6, dtype='f')[None, None, :]
        kernel = np.exp(-.5 * (k / uniform(.4, 2.1)) ** 2)
        kernel = np.where(uniform() < .46, abs(k) <= np.floor(uniform(.75, 2.35)), kernel)
        kernel /= kernel.sum(-1, keepdims=True)
        blurred = clean
        for axis in (1, 2):
            windows = np.lib.stride_tricks.sliding_window_view(blurred, 11, axis=axis)
            blurred = np.einsum('bhwk,bk->bhw', windows, kernel[:, 0])
        blurred = blurred[:, 1:-1, 1:-1]
        blurred += rng.normal(0, 1, blurred.shape).astype('f') * uniform(0, .003)
        source = np.round(np.clip(blurred, 0., 1.) * 255) / 255
        target = clean[:, 6:-6, 6:-6]
        def pack(a):
            return a.reshape(64, side//3, 3, side//3, 3).transpose(0, 1, 3, 2, 4).reshape(64, side//3, side//3, 9)
        edge = np.pad(source, ((0,0), (1,1), (1,1)), mode='edge')
        lap = 4 * source - edge[:, :-2, 1:-1] - edge[:, 2:, 1:-1] - edge[:, 1:-1, :-2] - edge[:, 1:-1, 2:]
        pairs.append(np.stack([pack(input_scale*(2*source-1) + lap_scale*lap), pack(2 * (target - source))], axis=1))
    return np.concatenate(pairs).astype('f')


def patches(x, k):
    # NHWC -> rows of 3x3 neighbourhoods in dy, dx, channel order.
    windows = np.lib.stride_tricks.sliding_window_view(x, (k, k), axis=(1, 2))
    return windows.transpose(0, 1, 2, 4, 5, 3).reshape(-1, k*k * x.shape[-1])


def forward(inputs):
    cache = []
    for idx, (weights, bias) in enumerate(layers):
        k = sizes[idx]
        cols = patches(inputs, k)
        z = cols @ weights + bias
        cache.append((inputs.shape, cols, z))
        out = np.maximum(z, .1 * z) if idx < 2 else z
        inputs = out.reshape(len(inputs), inputs.shape[1]-k+1, inputs.shape[2]-k+1, -1)
    return cache, inputs


def backward(cache, grad):
    grads = []
    for idx in reversed(range(3)):
        shape, cols, z = cache[idx]
        grad = grad.reshape(z.shape)
        if idx < 2:
            grad[z < 0] *= .1
        grads.append(np.concatenate([(cols.T @ grad).ravel(), grad.sum(0)]))
        if idx:
            w = layers[idx][0]
            n, h, l, c = shape
            k = sizes[idx]
            d = (grad @ w.T).reshape(n, h-k+1, l-k+1, k, k, c)
            grad = np.zeros(shape, 'f')
            for y in range(k):
                for x in range(k):
                    grad[:, y:y+h-k+1, x:x+l-k+1] += d[:, :, :, y, x]
    return np.concatenate(grads[::-1])


def train():
    data = examples()
    validation = examples(128)
    m, v = np.zeros_like(params), np.zeros_like(params)
    for step in range(1, 48001):
        samples = data[rng.integers(0, len(data), batch)]
        cache, out = forward(samples[:, 0])
        error = out - samples[:, 1, 3:-3, 3:-3]
        grad = error / np.sqrt(.12**2 + error**2) / error.size
        g = backward(cache, grad)
        m = .9 * m + .1 * g
        v = .999 * v + .001 * g * g
        rate = .002 if step <= 27500 else .0006 if step <= 43000 else .00018
        params[:] -= rate * np.sqrt(1 - .999**step) / (1 - .9**step) * m / (np.sqrt(v) + 1e-8)
        if step % 3000 == 0 or step == 1:
            valid = forward(validation[:, 0])[1]
            ref = validation[:, 1, 3:-3, 3:-3]
            print(f'{step:5}  {time.monotonic()-start:.1f}s  validation MAE {abs(valid-ref).mean()*127.5:.2f} / {abs(ref).mean()*127.5:.2f}', file=sys.stderr)


def initialize(seed):
    global rng, params, layers
    rng = np.random.default_rng(seed)
    params = np.zeros(sum((k*k*i+1)*o for k, i, o in zip(sizes, channels, channels[1:])), 'f')
    pos = 0
    layers = []
    for idx, (i, o) in enumerate(zip(channels, channels[1:])):
        k = sizes[idx]
        count = k*k * i * o
        w = params[pos:pos+count].reshape(k*k*i, o)
        w[:] = rng.standard_normal(w.shape) * np.sqrt(2/(k*k*i)) * (.08 if idx == 2 else 1.)
        layers.append((w, params[pos+count:pos+count+o]))
        pos += count + o


def export(name, source):
    # Use exactly the exported precision for the reference computation.
    params[:] = np.round(params.astype('d'), 7)
    probe = ((np.arange(576) * 37 + 11) % 256).astype('f').reshape(1, 8, 8, 9)
    print('reference', forward(probe / 127.5 - 1)[1].ravel(), file=sys.stderr)
    print(f'// Generated by tools/{source}. Each layer stores HWIO weights followed by biases.')
    print(f'export const {name} = new Float32Array([')
    for i in range(0, len(params), 12):
        print('  ' + ', '.join(f'{x:.7f}' for x in params[i:i+12]) + ',')
    print('])')


if __name__ == '__main__':
    start = time.monotonic()
    initialize(78040)
    train()
    export('cnnWeights','train-cnn.py')
