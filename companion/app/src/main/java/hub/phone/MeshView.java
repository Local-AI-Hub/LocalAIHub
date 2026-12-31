package hub.phone;

import android.content.Context;
import android.graphics.*;
import android.opengl.*;
import android.view.*;
import java.io.IOException;
import java.nio.*;
import javax.microedition.khronos.egl.EGLConfig;
import javax.microedition.khronos.opengles.GL10;

// Fixed-function, read-only renderer. No browser, shader strings or resource URLs.
final class MeshView extends GLSurfaceView implements GLSurfaceView.Renderer {
    static class Part {
        int count,texture;
        final float[] color=new float[4];
        ByteBuffer vertices;
        Bitmap bitmap;
    }
    static class Scene {
        final Part[] parts;
        int triangles,textures;
        Scene(byte[] bytes)throws IOException{
            ByteBuffer b=ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN);
            int size=b.getInt(),pixels=0;
            if(size<1||size>64)throw new IOException();
            parts=new Part[size];
            for(int i=0;i<size;i++){
                Part p=parts[i]=new Part();
                p.count=b.getInt();int length=b.getInt();
                if(p.count<=0||p.count%3!=0||p.count>300000||(triangles+=p.count/3)>100000||length<0||length>4194304)throw new IOException();
                for(int j=0;j<4;j++)p.color[j]=b.getFloat();
                int n=p.count*32;
                if(b.remaining()<n+length)throw new IOException();
                p.vertices=ByteBuffer.allocateDirect(n).order(ByteOrder.nativeOrder());
                p.vertices.put(bytes,b.position(),n).rewind();b.position(b.position()+n);
                if(length>0){
                    BitmapFactory.Options opt=new BitmapFactory.Options();opt.inJustDecodeBounds=true;
                    BitmapFactory.decodeByteArray(bytes,b.position(),length,opt);
                    int w=opt.outWidth,h=opt.outHeight;
                    if(w<=0||h<=0||w>4096||h>4096||!("image/png".equals(opt.outMimeType)||"image/jpeg".equals(opt.outMimeType)))throw new IOException();
                    opt.inSampleSize=1;
                    while(Math.max(w,h)/opt.inSampleSize>2048)opt.inSampleSize*=2;
                    if((pixels+=w*h/opt.inSampleSize/opt.inSampleSize)>6291456)throw new IOException();
                    opt.inJustDecodeBounds=false;opt.inPreferredConfig=Bitmap.Config.ARGB_8888;
                    p.bitmap=BitmapFactory.decodeByteArray(bytes,b.position(),length,opt);
                    if(p.bitmap==null)throw new IOException();
                    b.position(b.position()+length);textures++;
                }
            }
            if(b.hasRemaining())throw new IOException();
        }
    }
    final Scene scene;
    final Runnable failure;
    volatile float yaw,pitch,zoom=1,x,y;
    float lastX,lastY,span;
    int pointers;
    MeshView(Context context,Scene scene,Runnable failure){
        super(context);this.scene=scene;this.failure=failure;
        setRenderer(this);setRenderMode(RENDERMODE_WHEN_DIRTY);
    }
    void reset(){yaw=pitch=x=y=0;zoom=1;requestRender();}
    public boolean onTouchEvent(MotionEvent e){
        int n=e.getPointerCount();
        float cx=e.getX(),cy=e.getY(),d=0;
        if(n>=2){
            d=(float)Math.hypot(cx-e.getX(1),cy-e.getY(1));
            cx=(cx+e.getX(1))/2;cy=(cy+e.getY(1))/2;
        }
        if(e.getActionMasked()==MotionEvent.ACTION_MOVE&&pointers==n){
            if(n==1){yaw+=(cx-lastX)*.5f;pitch=Math.max(-90,Math.min(90,pitch+(cy-lastY)*.5f));}
            else if(span>1){
                zoom=Math.max(.2f,Math.min(12f,zoom*d/span));
                float unit=2.3f/Math.max(1,Math.min(getWidth(),getHeight()));
                x+=(cx-lastX)*unit;y-=(cy-lastY)*unit;
            }
            requestRender();
        }
        pointers=n;lastX=cx;lastY=cy;span=d;return true;
    }
    public void onSurfaceCreated(GL10 g,EGLConfig config){
        try{
            g.glClearColor(.04f,.065f,.105f,1);
            g.glEnable(GL10.GL_DEPTH_TEST);g.glEnable(GL10.GL_NORMALIZE);
            g.glEnable(GL10.GL_LIGHTING);g.glEnable(GL10.GL_LIGHT0);g.glEnable(GL10.GL_COLOR_MATERIAL);
            g.glLightfv(GL10.GL_LIGHT0,GL10.GL_POSITION,new float[]{.4f,.7f,1,0},0);
            g.glLightfv(GL10.GL_LIGHT0,GL10.GL_AMBIENT,new float[]{.35f,.35f,.35f,1},0);
            g.glEnableClientState(GL10.GL_VERTEX_ARRAY);g.glEnableClientState(GL10.GL_NORMAL_ARRAY);
            for(Part p:scene.parts)if(p.bitmap!=null){
                int[] ids=new int[1];g.glGenTextures(1,ids,0);p.texture=ids[0];
                g.glBindTexture(GL10.GL_TEXTURE_2D,p.texture);
                g.glTexParameterf(GL10.GL_TEXTURE_2D,GL10.GL_TEXTURE_MIN_FILTER,GL10.GL_LINEAR);
                g.glTexParameterf(GL10.GL_TEXTURE_2D,GL10.GL_TEXTURE_WRAP_S,GL10.GL_CLAMP_TO_EDGE);
                g.glTexParameterf(GL10.GL_TEXTURE_2D,GL10.GL_TEXTURE_WRAP_T,GL10.GL_CLAMP_TO_EDGE);
                GLUtils.texImage2D(GL10.GL_TEXTURE_2D,0,p.bitmap,0);
            }
            if(g.glGetError()!=GL10.GL_NO_ERROR)post(failure);
        }catch(RuntimeException|OutOfMemoryError e){post(failure);}
    }
    public void onSurfaceChanged(GL10 g,int w,int h){
        g.glViewport(0,0,w,h);g.glMatrixMode(GL10.GL_PROJECTION);g.glLoadIdentity();
        float unit=1.15f/Math.max(1,Math.min(w,h));
        g.glOrthof(-w*unit,w*unit,-h*unit,h*unit,-16,16);g.glMatrixMode(GL10.GL_MODELVIEW);
    }
    public void onDrawFrame(GL10 g){
        g.glClear(GL10.GL_COLOR_BUFFER_BIT|GL10.GL_DEPTH_BUFFER_BIT);g.glLoadIdentity();
        g.glTranslatef(x,y,0);g.glScalef(zoom,zoom,zoom);
        g.glRotatef(pitch,1,0,0);g.glRotatef(yaw,0,1,0);
        for(Part p:scene.parts){
            g.glColor4f(p.color[0],p.color[1],p.color[2],1);
            ByteBuffer b=p.vertices;
            b.position(0);g.glVertexPointer(3,GL10.GL_FLOAT,32,b);
            b.position(12);g.glNormalPointer(GL10.GL_FLOAT,32,b);
            if(p.texture!=0){
                g.glEnable(GL10.GL_TEXTURE_2D);g.glBindTexture(GL10.GL_TEXTURE_2D,p.texture);
                g.glEnableClientState(GL10.GL_TEXTURE_COORD_ARRAY);
                b.position(24);g.glTexCoordPointer(2,GL10.GL_FLOAT,32,b);
            }else{
                g.glDisable(GL10.GL_TEXTURE_2D);g.glDisableClientState(GL10.GL_TEXTURE_COORD_ARRAY);
            }
            g.glDrawArrays(GL10.GL_TRIANGLES,0,p.count);
        }
    }
}
