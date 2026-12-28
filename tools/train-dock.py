"""Train the 10,023 parameter glass model offline. Only NumPy is needed.

VECLIB_MAXIMUM_THREADS=1 python3 tools/train-dock.py > CapturePro/dockWeights.ts
Train and validation sets are synthetic and disjoint. The device only runs TS.
"""
import sys
import time
import numpy as np
from pathlib import Path
from importlib.util import module_from_spec, spec_from_file_location

spec = spec_from_file_location('deblur', Path(__file__).with_name('train-cnn.py'))
net = module_from_spec(spec)
spec.loader.exec_module(net)

side = 12
res = side * 3
size = 64
b = (size, 1, 1, 1)
x = np.arange(res, dtype='f')[None,None,None,:] + 0.5
y = x.swapaxes(2,3)
idx = np.arange(size)[:,None,None,None]
view = np.arange(4)[None,:,None,None]


def blur(a, radius):
    for axis in (3, 2):
        shifted = a.swapaxes(-1,axis)
        w = np.pad(shifted, ((0,0),(0,0),(0,0),(radius+1,radius)), mode='edge').cumsum(-1)
        a = ((w[...,2*radius+1:]-w[...,:-2*radius-1])/(2*radius+1)).swapaxes(-1,axis)
    return a


def cells(a):
    return a.reshape(size,-1,side,3,side,3).mean((3,5))


def batch_examples(rng):
    def r(a=0., z=1., dims=b):
        return rng.uniform(a,z,dims).astype('f')

    def p(a=0., z=1.):
        return r(a,z,(size,4,1,1))

    # Work in one colour plane. At runtime RGB channels share the weights.
    # Four independently drawn sections of a scrolling page share one dock.
    base = np.where(p()<.45, p(.88,1),p(.02,.98))
    clean = base + (x-18)*p(-.005,.005) + (y-18)*p(-.005,.005)
    simple = p() < .44
    for j in range(8):
        dx,dy = x-p(-6,42), y-p(-6,42)
        angle = np.where(p()<.54,0,p(-1.5,1.5))
        u,v = np.cos(angle),np.sin(angle)
        w,h = p(.6,18),p(.6,17)
        rect = np.minimum(w-abs(u*dx+v*dy),h-abs(u*dy-v*dx))
        ring = w-np.sqrt(dx*dx+dy*dy)
        stroke = p(.4,2.5)-abs(u*dx+v*dy)
        dist = np.where(p()<.28,ring,np.where(p()<.2,stroke,rect))
        t = np.clip(.5+dist/p(.5,2.8),0,1)*(p()>.27)*(~simple | (j<2))
        clean = clean*(1-t)+t*p()
    # Mix broad, nearly uniform cards with diagonal high contrast edges.
    # Teach long-range colour continuity beneath material and icon masks.
    stripe = abs(x-p(-2,38)-p(-.65,.65)*(y-18)) < p(1,6)
    clean = np.where(simple & (p()<.38) & stripe,p(.75,1),clean)
    clean = np.where(p()<.09,base,clean)
    clean += rng.standard_normal(clean.shape, dtype='f')*p(0,.03)
    clean = np.clip(clean,0,1)
    # Crop a random window inside a gap. The two known boundary rows
    # may be on the same picture, in a gutter, or on adjacent cards.
    rows = rng.integers(3,20,b)
    lo = np.floor(r()*(rows-1)).astype(int)
    iy = np.arange(side)[None,None,:,None] + lo - 5
    start,stop = 3*(5-lo),3*(5-lo+rows)
    for edge in [start,stop]:
        choose = (y < edge if edge is start else y >= edge) & (p()<.44)
        clean = np.where(choose, p(.91,1),clean)
    def edge_row(at):
        drawn = clean[idx,view,at.clip(0,res-1),np.arange(res)]
        remote = np.where(p()<.5,p(),clean[idx,view,at.clip(0,res-1),np.arange(res)])
        return np.where((at<0)|(at>=res),remote,drawn)
    upper = edge_row(start-1)
    lower = edge_row(stop)
    clean = clean.astype('f')
    # Depth-dependent transmission, tint and curved specular rim.
    depth = (y-start).astype('f')
    rho = (depth/(3*rows)).clip(0,1).astype('f')
    curved = r()<.83
    radius = r(5,28)
    dx = np.maximum(0, r(0,20)-x) * (r()<.24)
    lip = radius - np.sqrt(dx*dx+np.maximum(0,radius-depth)**2)
    light = np.where(r()<.76, r(.82,1), r(.01,.18))
    gain = r(.12,.58)
    a = gain * np.where(curved,1+r(-.95,1.25)*(rho-.5),1)
    a = np.clip(a,.055,.9)
    tint = (light + curved*r(-.16,.16)*rho).clip(0,1)
    # Spatially smooth blur and refractive displacement shared by views.
    soft = np.where(r()<.55,blur(clean,1),blur(blur(clean,2),2))
    soft = np.where(r()<.16,blur(blur(clean,4),3),soft)
    soft = np.where(r()<.15,clean,soft)
    power = curved*np.exp(-abs(lip)/r(1,9))
    sx = (x + power*r(-3.5,3.5) + r(-1.4,1.4)*curved).astype(int).clip(0,res-1)
    sy = (y + power*r(-4,5) + r(-1.5,1.5)*curved).astype(int).clip(0,res-1)
    soft = soft[idx,view,sy,sx]
    seen = a*soft+(1-a)*tint
    reflect = (curved*r(0,.85)*np.exp(-abs(lip)/r(.3,2.5)))
    seen = seen*(1-reflect)+reflect
    seen = np.where(curved & (lip < 0),clean,seen)
    seen = np.where(curved & (lip>=0) & (lip < r(0,.85)),r(),seen)
    # Opaque fixed symbols, captions and buttons. Some span several cells.
    for _ in range(2):
        cx,cy = x-r(3,33),y-r(0,36)
        disc = np.sqrt(cx*cx+cy*cy)-r(1,9)
        icon = np.where(r()<.45,abs(disc)<r(.6,2),disc<0)
        icon |= (abs(cx)<r(2,9)) & (abs(cy-9)<r(.3,1.7))
        seen = np.where(icon & (r()<.64),r(),seen)
    seen = np.round((seen + rng.standard_normal(seen.shape,dtype='f')*r(0,.004)).clip(0,1)*255)/255
    # Replicate boundary cells outside the sampled interval, just as on iOS.
    iy0 = iy.clip(0,rows-1)
    ys = (iy0-lo+5).clip(0,side-1)
    def observed(a):
        return cells(a)[idx,view,ys,np.arange(side)]
    ref = observed(clean)[:,1:]
    all_seen = observed(seen)
    obs,hidden = all_seen[:,0:1],all_seen[:,1:]
    count = np.where(r()<.22,2,3)
    valid = np.arange(3)[None,:,None,None] < count
    def avg(a):
        return (a*valid).sum(1,keepdims=True)/count
    cm, sm = avg(ref),avg(hidden)
    low,high = np.where(valid,ref,2).argmin(1,keepdims=True),np.where(valid,ref,-1).argmax(1,keepdims=True)
    def span(a):
        return np.take_along_axis(a,high,1) - np.take_along_axis(a,low,1)
    def anchor(a):
        return np.broadcast_to(a[:,:1].reshape(size,1,1,side,3).mean(-1),obs.shape)
    estimated = np.clip(gain*r(.62,1.19),.06,.95)
    data = np.concatenate(np.broadcast_arrays(2*cm-1, 4*(obs-sm), span(ref), 4*span(hidden),
        2*sm-1, 2*anchor(upper)-1, 2*anchor(lower)-1, 2*(iy0+.5)/rows-1, 2*estimated),axis=1)
    target = clean[:,0].reshape(size,side,3,side,3).transpose(0,1,3,2,4).reshape(size,side,side,9)
    mask = (iy==iy0).astype('f').transpose(0,2,3,1)
    return (np.ascontiguousarray(data.transpose(0,2,3,1),dtype='f'),
            (2*target-1)[:,3:-3,3:-3], mask[:,3:-3])


def dataset(seed, n):
    rng = np.random.default_rng(seed)
    return [np.concatenate(v) for v in zip(*(batch_examples(rng) for _ in range(n//size)))]


def train():
    start = time.monotonic()
    net.initialize(38190)
    data = dataset(22815, 16384)
    xval,yval,wval = dataset(20261228, 512)
    params, layers = net.params, net.layers
    rng = np.random.default_rng(72504)
    m,v = np.zeros_like(params),np.zeros_like(params)
    print(f'{len(params)} weights, {len(data[0])} train, {len(xval)} validation',file=sys.stderr)
    for step in range(1,54001):
        ids = rng.integers(0,len(data[0]),12)
        samples, ref, mask = [a[ids] for a in data]
        cache, out = net.forward(samples)
        error = out-ref
        grad = mask*error/np.sqrt(.055**2+error**2)/error.size
        g = net.backward(cache,grad)
        m = .9*m+.1*g
        v = .999*v+.001*g*g
        rate = .0017 if step <= 34000 else .00052 if step <= 47000 else .00014
        params[:] -= rate * np.sqrt(1-.999**step)/(1-.9**step)*m/(np.sqrt(v)+1e-8)
        if step % 3000 == 0 or step == 1:
            pred = net.forward(xval)[1]
            def mae(a):
                return (abs(a-yval)*wval).mean()*127.5/wval.mean()
            print(f'{step:5} {time.monotonic()-start:.1f}s validation MAE {mae(pred.clip(-1,1)):.3f}, upper edge {mae(xval[:,3:-3,3:-3,5:6]):.3f}', file=sys.stderr)
    net.export('dockWeights','train-dock.py')


if __name__ == '__main__':
    train()
