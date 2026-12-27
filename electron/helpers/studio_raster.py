"""Shared pixel-center coverage for headless Blender and surface workers."""
import numpy as np


def raster(tris,n):
    """Pixel center barycentrics in bounded batches. Reused for depth and UV coverage."""
    xy=tris.astype(np.float64)*n-.5
    lo=np.maximum(np.ceil(xy.min(1)).astype(int),0)
    extent=np.maximum(0,np.minimum(np.floor(xy.max(1)).astype(int),n-1)-lo+1)
    ends=np.cumsum(extent.prod(1))
    if ends[-1]>64000000: raise ValueError('Surface exceeds the projection work limit. Reduce the model.')
    for start in range(0,ends[-1],131072):
        ids=np.arange(start,min(ends[-1],start+131072))
        f=ends.searchsorted(ids,side='right')
        offset=ids-(ends[f]-extent[f,0]*extent[f,1])
        x=lo[f,0]+offset%extent[f,0]
        y=lo[f,1]+offset//extent[f,0]
        a,b,c=xy[f].transpose(1,2,0)
        X,Y=x-a[0],y-a[1]
        b-=a
        c-=a
        det=b[0]*c[1]-b[1]*c[0]
        det[abs(det)<1e-12]=np.nan
        u=(X*c[1]-Y*c[0])/det
        v=(Y*b[0]-X*b[1])/det
        k=(u>=0)&(v>=0)&(u+v<=1)
        yield y[k]*n+x[k],f[k],np.stack((1-u[k]-v[k],u[k],v[k]),1).astype('f')
