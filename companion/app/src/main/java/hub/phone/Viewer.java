package hub.phone;

import android.app.Dialog;
import android.graphics.*;
import android.media.*;
import android.os.*;
import android.view.*;
import android.widget.*;
import java.io.*;
import java.util.Base64;
import org.json.*;
import static hub.phone.Main.obj;

// Android receives bytes only. No URL, file grant, external player or persistent cache.
final class Viewer {
    final Main a;
    final Session session=Session.current;
    final Handler timer=new Handler(Looper.getMainLooper());
    Dialog dialog;
    MediaPlayer player;
    MeshView mesh;
    volatile boolean closed;
    Viewer(Main a){this.a=a;}
    static boolean image(String n){return n.matches("(?i).*\\.(png|jpe?g|webp|bmp|gif)$");}
    static boolean model(String name){return name.matches("(?i).*\\.glb$");}
    static String action(String n){return model(n)?"Preview model":PlainText.supports(n)?"Read text":image(n)?"Open image":"Play media";}
    static boolean supports(String n){return model(n)||PlainText.supports(n)||image(n)||n.matches("(?i).*\\.(mp4|mov|webm|mkv|m4a|aac|mp3|wav|ogg|flac|opus|3gp)$");}
    boolean valid(){return !closed&&session!=null&&session==Session.current&&a.connected;}
    void close(){
        if(closed)return;
        closed=true;timer.removeCallbacksAndMessages(null);
        if(mesh!=null)mesh.onPause();
        if(dialog!=null)dialog.dismiss();
        MediaPlayer p=player;
        if(p!=null)new Thread(p::release).start();
    }
    void failed(){failed("Playback unavailable. Check connection or codec, try a still frame or save the original.");}
    void failed(String message){
        a.ui(()->{
            if(closed)return;
            close();Toast.makeText(a,message,Toast.LENGTH_LONG).show();
        });
    }
    final class Source extends MediaDataSource {
        final String id;final long length;
        long start=-1;byte[] block;
        Source(JSONObject item)throws Exception{id=item.getString("id");length=item.getLong("bytes");if(length<=0||length>8589934592L)throw new IOException();}
        public long getSize(){return length;}
        public void close(){block=null;}
        public synchronized int readAt(long pos,byte[] out,int off,int size)throws IOException{
            if(!valid()||pos<0)throw new IOException();
            if(pos>=length)return -1;
            try{
                if(block==null||pos<start||pos>=start+block.length){
                    JSONObject chunk=a.post("download",obj("id",id,"offset",pos));
                    byte[] data=Base64.getDecoder().decode(chunk.getString("data"));
                    if(!valid()||chunk.getLong("offset")!=pos||chunk.getLong("total")!=length||data.length!=Math.min(length-pos,1048576))throw new IOException();
                    start=pos;block=data;
                }
                int at=(int)(pos-start),n=Math.min(size,block.length-at);
                System.arraycopy(block,at,out,off,n);return n;
            }catch(Exception e){throw new IOException();}
        }
    }
    void open(String id,String name){
        dialog=new Dialog(a,android.R.style.Theme_Material_NoActionBar_Fullscreen);
        dialog.getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        dialog.setOnDismissListener(d->close());
        LinearLayout panel=a.box(false);panel.setBackgroundColor(Main.BG);panel.setPadding(20,24,20,24);
        panel.setOnApplyWindowInsetsListener((v,i)->{
            v.setPadding(20+i.getSystemWindowInsetLeft(),24+i.getSystemWindowInsetTop(),20+i.getSystemWindowInsetRight(),24+i.getSystemWindowInsetBottom());return i;
        });
        panel.addView(a.btn("Close",false,this::close));
        TextView label=a.text("Loading original...",15,Main.INK);panel.addView(label);
        dialog.setContentView(panel);dialog.show();
        a.io.execute(()->{
            try{
                if(model(name)){
                    Source packed=new Source(a.post("modelPreview",obj("id",id)));
                    if(packed.length>16777216)throw new IOException();
                    MeshView.Scene scene=new MeshView.Scene(read(packed));
                    a.ui(()->{
                        if(!valid())return;
                        label.setText(scene.triangles+" triangles / "+scene.parts.length+" parts / "+scene.textures+" textures"+(char)10+
                            "Static preview. Drag to orbit. Pinch or use two fingers to pan.");
                        mesh=new MeshView(a,scene,()->failed("This phone cannot display the model. Save the original."));
                        panel.addView(a.btn("Reset view",false,mesh::reset));
                        panel.addView(mesh,new LinearLayout.LayoutParams(-1,0,1));
                    });
                    return;
                }
                JSONObject files=a.post("files",obj("id",id));
                if(files.getBoolean("zip"))throw new IOException();
                Source source=new Source(files.getJSONArray("files").getJSONObject(0));
                if(PlainText.supports(name)){
                    if(source.length>262144){failed("Text exceeds 256 KiB. Save the original to read it in full.");return;}
                    String value=PlainText.decode(read(source));
                    a.ui(()->{if(valid())showText(panel,label,value);});
                }else if(image(name)){
                    if(source.length>24*1024*1024)throw new IOException();
                    byte[] bytes=read(source);
                    BitmapFactory.Options opts=new BitmapFactory.Options();opts.inJustDecodeBounds=true;
                    BitmapFactory.decodeByteArray(bytes,0,bytes.length,opts);
                    int w=opts.outWidth,h=opts.outHeight;
                    if(w<=0||h<=0||(long)w*h>80000000)throw new IOException();
                    opts.inJustDecodeBounds=false;opts.inSampleSize=1;
                    while((long)w*h/opts.inSampleSize/opts.inSampleSize>8000000||Math.max(w,h)/opts.inSampleSize>8192)opts.inSampleSize*=2;
                    Bitmap bitmap=BitmapFactory.decodeByteArray(bytes,0,bytes.length,opts);
                    if(bitmap==null)throw new IOException();
                    a.ui(()->{
                        if(!valid())return;
                        label.setText(w+" × "+h+"   /   Pinch to zoom, drag to pan");
                        ImageView view=new ImageView(a);view.setImageBitmap(bitmap);
                        FrameLayout bounds=new FrameLayout(a);bounds.addView(view);
                        panel.addView(bounds,new LinearLayout.LayoutParams(-1,0,1));
                        ScaleGestureDetector zoom=new ScaleGestureDetector(a,new ScaleGestureDetector.SimpleOnScaleGestureListener(){
                            public boolean onScale(ScaleGestureDetector g){
                                float s=Math.max(1,Math.min(10,view.getScaleX()*g.getScaleFactor()));
                                view.setScaleX(s);view.setScaleY(s);return true;
                            }
                        });
                        float[] prev=new float[2];
                        view.setOnTouchListener((v,e)->{
                            zoom.onTouchEvent(e);float x=e.getRawX(),y=e.getRawY();
                            if(e.getActionMasked()==MotionEvent.ACTION_MOVE&&e.getPointerCount()==1){
                                float dx=v.getWidth()*(v.getScaleX()-1)/2,dy=v.getHeight()*(v.getScaleY()-1)/2;
                                v.setTranslationX(Math.max(-dx,Math.min(dx,v.getTranslationX()+x-prev[0])));
                                v.setTranslationY(Math.max(-dy,Math.min(dy,v.getTranslationY()+y-prev[1])));
                            }
                            prev[0]=x;prev[1]=y;return true;
                        });
                    });
                }else a.ui(()->{if(valid())play(panel,label,source);});
            }catch(Exception|OutOfMemoryError e){
                if(PlainText.supports(name))failed("Cannot read UTF-8 text. Refresh or save the original.");
                else if(model(name))failed("Unsupported or oversized GLB. Refresh or save the original.");
                else failed();
            }
        });
    }
    byte[] read(Source source)throws IOException{
        byte[] bytes=new byte[(int)source.length];
        for(int i=0;i<bytes.length;)i+=source.readAt(i,bytes,i,bytes.length-i);
        return bytes;
    }
    void showText(LinearLayout panel,TextView label,String value){
        label.setText("Plain text / Hold to select and copy");
        TextView body=a.text("",16,Main.INK);
        body.setTextIsSelectable(true);body.setAutoLinkMask(0);body.setText(value);
        ScrollView scroll=new ScrollView(a);scroll.addView(body);
        EditText query=new EditText(a);query.setSingleLine(true);query.setHint("Find exact text");
        query.setSaveEnabled(false);panel.addView(query);
        LinearLayout controls=a.box(true);
        controls.addView(a.btn("Find next",false,()->{
            String term=query.getText().toString();if(term.isEmpty())return;
            int index=value.indexOf(term,Math.max(0,body.getSelectionEnd()));
            if(index<0)index=value.indexOf(term);
            if(index<0){label.setText("No match");return;}
            label.setText("Match / Hold to copy");body.requestFocus();
            android.text.Selection.setSelection((android.text.Spannable)body.getText(),index,index+term.length());
            scroll.scrollTo(0,body.getLayout().getLineTop(body.getLayout().getLineForOffset(index)));
        }),new LinearLayout.LayoutParams(0,-2,1));
        controls.addView(a.btn("Copy all",false,()->{
            android.content.ClipData clip=android.content.ClipData.newPlainText("Hub output",value);
            PersistableBundle extras=new PersistableBundle();extras.putBoolean("android.content.extra.IS_SENSITIVE",true);
            clip.getDescription().setExtras(extras);
            a.getSystemService(android.content.ClipboardManager.class).setPrimaryClip(clip);
            label.setText("Copied to clipboard");
        }),new LinearLayout.LayoutParams(0,-2,1));
        panel.addView(controls);panel.addView(scroll,new LinearLayout.LayoutParams(-1,0,1));
    }
    String clock(int ms){return java.lang.String.format("%d:%02d",ms/60000,ms/1000%60);}
    void play(LinearLayout panel,TextView label,Source source){
        MediaPlayer p=player=new MediaPlayer();
        FrameLayout bounds=new FrameLayout(a);panel.addView(bounds,new LinearLayout.LayoutParams(-1,0,1));
        SurfaceView surface=new SurfaceView(a);bounds.addView(surface);
        p.setOnVideoSizeChangedListener((m,w,h)->{
            if(!valid()||w<=0||h<=0)return;
            float ratio=Math.min((float)bounds.getWidth()/w,(float)bounds.getHeight()/h);
            if(ratio>0)surface.setLayoutParams(new FrameLayout.LayoutParams(Math.round(w*ratio),Math.round(h*ratio),Gravity.CENTER));
        });
        SeekBar seek=new SeekBar(a);seek.setEnabled(false);panel.addView(seek);
        Button toggle=a.btn("Pause",true,()->{
            if(p.isPlaying()){p.pause();}else p.start();
        });toggle.setEnabled(false);panel.addView(toggle);
        p.setOnErrorListener((m,w,e)->{failed();return true;});
        p.setOnPreparedListener(m->{
            if(!valid())return;
            int duration=m.getDuration();
            if(duration<=0){failed();return;}
            toggle.setEnabled(true);seek.setMax(duration);seek.setEnabled(true);
            seek.setOnSeekBarChangeListener(new SeekBar.OnSeekBarChangeListener(){
                public void onStartTrackingTouch(SeekBar b){}
                public void onStopTrackingTouch(SeekBar b){if(valid())m.seekTo(b.getProgress(),MediaPlayer.SEEK_CLOSEST);}
                public void onProgressChanged(SeekBar b,int v,boolean user){}
            });
            m.start();
            timer.post(new Runnable(){public void run(){
                if(!valid()){close();return;}
                try{
                    int t=m.getCurrentPosition();if(!seek.isPressed())seek.setProgress(t);
                    label.setText(clock(t)+" / "+clock(duration));toggle.setText(m.isPlaying()?"Pause":"Play");
                    timer.postDelayed(this,400);
                }catch(IllegalStateException e){failed();}
            }});
        });
        surface.getHolder().addCallback(new SurfaceHolder.Callback(){
            public void surfaceCreated(SurfaceHolder h){
                if(!valid())return;
                try{p.setDisplay(h);p.setDataSource(source);p.prepareAsync();}catch(Exception e){failed();}
            }
            public void surfaceChanged(SurfaceHolder h,int f,int w,int d){}
            public void surfaceDestroyed(SurfaceHolder h){close();}
        });
    }
}
