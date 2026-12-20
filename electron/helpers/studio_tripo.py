"""Local inference for the published stabilityai/TripoSR 512px checkpoint.
Stream parameters by layer, chunk attention and evaluate only a slab of the field at once.
"""
import sys, json, time, os, math
started=time.perf_counter()
import torch
import torch.nn.functional as F
import numpy as np
from PIL import Image,ImageOps
from skimage import measure
import trimesh

def report(stage):
    print('HUB_STAGE '+stage,flush=True)

def tensor(key):
    return state[key].to(device)

def linear(x,key):
    return F.linear(x,tensor(key+'.weight'),tensor(key+'.bias') if key+'.bias' in state else None)

def norm(x,key,eps=1e-5):
    return F.layer_norm(x,(x.size(-1),),tensor(key+'.weight'),tensor(key+'.bias'),eps)

def attention(q,k,v):
    def split(x):
        return x.reshape(1,-1,x.size(-1)//64,64).transpose(1,2)
    k,v=split(k),split(v)
    pieces=[F.scaled_dot_product_attention(part,k,v) for part in split(q).split(256,dim=2)]
    return torch.cat(pieces,dim=2).transpose(1,2).reshape_as(q)

def encode(file):
    with Image.open(file) as src:
        if src.width*src.height>40000000:raise ValueError('image size')
        image=ImageOps.exif_transpose(src).convert('RGBA')
    bounds=image.getchannel('A').getbbox()
    if not bounds:raise ValueError('empty image')
    crop=ImageOps.contain(image.crop(bounds),(435,435),Image.Resampling.LANCZOS)
    bg=Image.new('RGB',(512,512),(128,128,128))
    bg.paste(crop,((512-crop.width)//2,(512-crop.height)//2),crop)
    x=torch.as_tensor(np.array(bg),device=device,dtype=torch.float32)/255
    x=(x-x.new_tensor([.485,.456,.406]))/x.new_tensor([.229,.224,.225])
    base='image_tokenizer.model.'
    emb=base+'embeddings.'
    patch=emb+'patch_embeddings.projection.'
    x=F.conv2d(x.permute(2,0,1).unsqueeze(0),tensor(patch+'weight'),tensor(patch+'bias'),stride=16)
    pos=tensor(emb+'position_embeddings')
    grid=pos[:,1:].transpose(1,2).reshape(1,768,14,14)
    grid=F.interpolate(grid,scale_factor=32.1/14,mode='bicubic',align_corners=False)
    x=torch.cat([tensor(emb+'cls_token')+pos[:,:1],x.flatten(2).transpose(1,2)+grid.flatten(2).transpose(1,2)],1)
    for i in range(12):
        b=base+'encoder.layer.'+str(i)+'.'
        n=norm(x,b+'layernorm_before',1e-12)
        y=attention(*(linear(n,b+'attention.attention.'+k) for k in ('query','key','value')))
        x=x+linear(y,b+'attention.output.dense')
        n=norm(x,b+'layernorm_after',1e-12)
        x=x+linear(F.gelu(linear(n,b+'intermediate.dense')),b+'output.dense')
    return norm(x,base+'layernorm',1e-12)

def reconstruct(context):
    seed=tensor('tokenizer.embeddings').permute(1,0,2,3).reshape(1,1024,-1)
    x=F.group_norm(seed,32,tensor('backbone.norm.weight'),tensor('backbone.norm.bias'),1e-6)
    x=linear(x.transpose(1,2),'backbone.proj_in')
    for i in range(16):
        if i%4==0:report('Reconstruction block '+str(i+1)+' of 16')
        b='backbone.transformer_blocks.'+str(i)+'.'
        for j in ['1','2']:
            n=norm(x,b+'norm'+j)
            kv=n if j=='1' else context
            a=b+'attn'+j+'.'
            y=attention(linear(n,a+'to_q'),linear(kv,a+'to_k'),linear(kv,a+'to_v'))
            x=x+linear(y,a+'to_out.0')
        value,gate=linear(norm(x,b+'norm3'),b+'ff.net.0.proj').chunk(2,-1)
        x=x+linear(value*F.gelu(gate),b+'ff.net.2')
        del value,gate
    x=linear(x,'backbone.proj_out')+seed.transpose(1,2)
    x=x.reshape(3,32,32,1024).permute(0,3,1,2)
    return F.conv_transpose2d(x,tensor('post_processor.upsample.weight'),tensor('post_processor.upsample.bias'),stride=2)

def query(planes,pts):
    outputs=[]
    for part in pts.split(8192):
        uv=torch.stack([part[:,[0,1]],part[:,[0,2]],part[:,[1,2]]]).unsqueeze(1)
        x=F.grid_sample(planes,uv,align_corners=False).reshape(120,-1).t()
        for i in range(0,18,2):
            x=F.silu(linear(x,'decoder.layers.'+str(i)))
        outputs.append(linear(x,'decoder.layers.18').cpu())
    return torch.cat(outputs)

def mesh(planes,res):
    axis=torch.linspace(-1,1,res,device=device)
    volume=np.empty((res,res,res),dtype=np.float32)
    for i in range(0,res,8):
        if i%32==0:report('Sampling surface '+str(i)+' / '+str(res))
        xyz=torch.stack(torch.meshgrid(axis[i:i+8],axis,axis,indexing='ij'),-1)
        volume[i:i+8]=query(planes,xyz.reshape(-1,3))[:,0].reshape(-1,res,res).numpy()
    report('Extracting vertex colors')
    verts,faces,_,_=measure.marching_cubes(volume,level=1+math.log(25),allow_degenerate=False)
    verts=np.ascontiguousarray(verts/(res-1)*2-1)
    colors=query(planes,torch.from_numpy(verts).to(device))[:,1:].sigmoid().numpy()
    # Convert Z-up field coordinates to glTF Y-up.
    result=trimesh.Trimesh(verts[:,[0,2,1]]*np.array([.87,.87,-.87]),faces,vertex_colors=colors,process=False)
    result.fix_normals()
    return result

def peak_memory():
    if os.name!='nt':return None
    import ctypes as c
    class Counters(c.Structure):
        _fields_=[('size',c.c_uint),('faults',c.c_uint),('peak',c.c_size_t),('other',c.c_size_t*7)]
    stats=Counters()
    stats.size=c.sizeof(stats)
    if c.windll.psapi.GetProcessMemoryInfo(c.c_void_p(-1),c.byref(stats),stats.size):return round(stats.peak/1048576)

if __name__=='__main__':
    job=json.load(open(sys.argv[1],encoding='utf8'))
    device='cuda' if job['mode']=='lowVram' else 'cpu'
    torch.set_num_threads(min(6,max(1,(os.cpu_count() or 2)//2)))
    if device=='cuda' and not torch.cuda.is_available():raise RuntimeError('CUDA unavailable')
    report('Loading checkpoint')
    state=torch.load(job['weights'],weights_only=True,map_location='cpu',mmap=True)
    with torch.inference_mode():
        report('Encoding subject')
        planes=reconstruct(encode(job['source']))
        model=mesh(planes,job['resolution'])
        model.export(job['output'],file_type='glb')
    gpu=device=='cuda'
    print('HUB_RESULT '+json.dumps(dict(mode=job['mode'],resolution=job['resolution'],
        seconds=round(time.perf_counter()-started,3),peakWorkingSetMB=peak_memory(),
        peakAllocatedMB=round(torch.cuda.max_memory_allocated()/1048576) if gpu else 0,
        peakReservedMB=round(torch.cuda.max_memory_reserved()/1048576) if gpu else 0,
        vertices=len(model.vertices),faces=len(model.faces),device=torch.cuda.get_device_name() if gpu else 'CPU')),flush=True)
