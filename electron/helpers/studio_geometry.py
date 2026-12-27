"""Bounded orthographic silhouette fit. No remeshing or implicit camera recovery."""
import numpy as np
from scipy.optimize import least_squares


def fit(s,cfg,stats,observe,depth_map,unit):
    doc=s.doc
    def retain(reason):
        stats.update(accepted=False)
        stats['warnings'].append('Kept the original geometry. '+reason)
    if s.unsupported:
        return retain('Use one indexed static surface with up to 200,000 triangles.')
    p=doc['meshes'][0]['primitives'][0]
    attrs=p['attributes']
    if (len(doc['nodes'])!=1 or any(k in doc['nodes'][0] for k in ('matrix','rotation','translation','scale'))
            or 'TANGENT' in attrs or 'normalTexture' in s.mat or 'NORMAL' not in attrs
            or p.get('mode',4)!=4):
        return retain('Use one untransformed mesh before normal baking.')
    values=[doc['accessors'][attrs[k]] for k in ('POSITION','NORMAL')]
    if any(a['componentType']!=5126 or 'sparse' in a for a in values):
        return retain('Use unpacked vertex positions and normals.')
    xyz=s.array(attrs['POSITION'],3)
    center=(xyz.min(0)+xyz.max(0))/2
    span=float(np.ptp(xyz,axis=0).max())
    if span<=0:
        return retain('Check the source dimensions.')
    calibration=dict(center=center.tolist(),width=span*cfg['frameSpan'])
    stats['calibration']=calibration
    n=192
    cameras=[]
    for v in cfg['photos']:
        cam,origin,scale,offset,mask,*_=observe(s,cfg,v,n,calibration)
        if mask[[0,-1]].any() or mask[:,[0,-1]].any() or mask.sum()<256:
            return retain('Use complete, unclipped masks with a margin.')
        y,x=np.where(mask)
        bounds=np.array([[x.min(),y.min()],[x.max()+1,y.max()+1]])/n
        cameras.append((cam[:,:2]*scale[:2],offset[:2],mask,bounds))
    axes=np.array([c[0][:,0]/np.linalg.norm(c[0][:,0]) for c in cameras])
    if np.min(abs(axes@axes.T))>.55 or max(abs(v['pitch']) for v in cfg['photos'])>35:
        return retain('Use near-level views at least 57 degrees apart modulo 180.')
    # Positive diagonal deformation keeps connectivity and winding. Determine
    # support planes from the same calibrated masks used for color projection.
    relative=xyz-center
    def scores(factors):
        rows=[]
        tris=(s.xyz-center)*np.asarray(factors,'f')
        for matrix,offset,mask,_ in cameras:
            uv=tris@matrix+offset
            projected=np.isfinite(depth_map(np.dstack((uv,tris[:,:,0])),n))
            rows.append(float((projected&mask).sum()/max(1,(projected|mask).sum())))
        return np.asarray(rows)
    before=scores(np.ones(3))
    stats['before']=before.round(5).tolist()
    if before.min()<.36 or before.mean()<.52:
        return retain('Inconsistent framing or low silhouette agreement.')
    confidence=np.clip((before-.3)/.4,.3,1)
    def residual(scale):
        errors=[]
        for weight,(matrix,offset,_,bounds) in zip(confidence,cameras):
            uv=relative@(scale[:,None]*matrix)+offset
            errors.extend(((np.array([uv.min(0),uv.max(0)])-bounds)*weight).ravel())
        return np.r_[errors,.025*(scale-1)]
    full=least_squares(residual,np.ones(3),bounds=(.48,1.32),loss='soft_l1',f_scale=.04,max_nfev=12).x
    best=0
    stats['candidates']=[]
    for strength in (.5,1.):
        factors=1+strength*(full-1)
        after=scores(factors)
        gain=float(np.average(after-before,weights=confidence))
        stats['candidates'].append(dict(scale=factors.tolist(),iou=after.round(5).tolist()))
        if gain>max(.008,best) and np.all(after>=before-.003) and after.min()>.55:
            best,chosen=gain,factors
    if not best:
        return retain('No consistent silhouette improvement.')
    # Preserve UV correspondences. Transform normals by the inverse transpose.
    s.bin=bytearray(s.bin)
    positions=s.array(attrs['POSITION'],3)
    normals=s.array(attrs['NORMAL'],3)
    if np.shares_memory(positions,normals):
        return retain('Use separate position and normal attributes.')
    positions[:]=relative*chosen+center
    normals[:]=unit(normals/chosen)
    for a,data in zip(values,(positions,normals)):
        a.update(min=data.min(0).tolist(),max=data.max(0).tolist())
    stats.update(accepted=True,scale=chosen.tolist(),weightedGain=round(best,5))
    stats['warnings'].append('Adjusted proportions from silhouettes. Check unseen details and texture stretch.')

