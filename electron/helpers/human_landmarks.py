"""Optional offline landmark pass in the configured capture environment."""
import os, sys, json
from mediapipe import Image
from mediapipe.tasks.python import vision, BaseOptions

cfg=json.load(open(sys.argv[1],encoding='utf8'))
root=cfg['dir']
result={}
for role,model in cfg['models'].items():
    print('HUB_STAGE Locating '+role+' landmarks',flush=True)
    try:
        face=role=='face'
        cls=vision.FaceLandmarker if face else vision.PoseLandmarker
        options=vision.FaceLandmarkerOptions if face else vision.PoseLandmarkerOptions
        base=BaseOptions(model_asset_path=model,delegate=BaseOptions.Delegate.CPU)
        with cls.create_from_options(options(base_options=base)) as task:
            for source in ((['face'] if cfg['portrait'] else [])+['head','front'] if face else ['front']):
                im=Image.create_from_file(os.path.join(root,source+'.png'))
                prediction=task.detect(im)
                rows=prediction.face_landmarks if face else prediction.pose_landmarks
                if rows:
                    result[role]=[[p.x,p.y,p.z,p.visibility or 0] for p in rows[0]]
                    if source=='head':
                        full=Image.create_from_file(os.path.join(root,'front.png'))
                        for row in result[role]:
                            row[0]=(row[0]*im.width-(im.width-full.width)//2)/full.width
                            row[1]=(row[1]*im.height-round(full.height*.045))/full.height
                            row[2]*=im.width/full.width
                        source='front'
                    if face:result['source']=source
                    break
    except Exception:
        continue
with open(os.path.join(root,'points.json'),'w') as stream:
    json.dump(result,stream,allow_nan=False)
print('HUB_RESULT '+json.dumps({key:len(result.get(key,[])) for key in ('body','face')}),flush=True)
