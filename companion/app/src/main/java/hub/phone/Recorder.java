package hub.phone;

import android.Manifest;
import android.content.pm.*;
import android.hardware.Camera;
import android.media.*;
import android.os.*;
import android.util.AtomicFile;
import android.view.*;
import android.widget.*;
import java.io.*;
import java.security.MessageDigest;
import java.util.*;
import org.json.*;
import static hub.phone.Main.*;

@SuppressWarnings("deprecation")
final class Recorder {
    final Main a;
    final File folder;
    final Handler ticker=new Handler(Looper.getMainLooper());
    Camera camera;
    MediaRecorder recorder;
    TextureView preview;
    TextView status,meter,transfer;
    ProgressBar level,progress;
    Button toggle;
    boolean active,front,linked,prepared;
    volatile boolean uploading,interrupt;
    String mode="webcamMic",ticket="",take="";
    int rotation,width,height,rate;
    long start;
    JSONObject metadata;
    Recorder(Main app){
        a=app;folder=new File(a.getFilesDir(),"takes");folder.mkdirs();
    }
    boolean video(){return !mode.equals("microphone");}
    boolean audio(){return !mode.equals("webcam");}
    boolean permitted(){return a.connected&&a.state!=null&&a.scope("capture");}
    boolean visible(){return a.tab.equals("Recorder");}
    String displayed="";
    String key(){return permitted()?"capture:"+a.state.optString("input"):"offline";}
    void refresh(){if(!active&&!prepared&&!uploading&&!displayed.equals(key()))show();}
    void show(){
        if(active)return;
        displayed=key();
        release();a.screen("Recorder");
        a.panel=a.card();
        JSONObject pending=permitted()?a.state.optJSONObject("input"):null;
        if(pending!=null){
            a.add(a.text("PIPELINE REQUEST",12,CYAN));
            a.line("A run is waiting for "+label(pending.optString("mode"))+". Capture and send require your approval.");
            a.button(ticket.equals(pending.optString("ticket"))?"Detach from request":"Accept request",()->{
                if(active)return;ticket=ticket.isEmpty()?pending.getString("ticket"):"";
                if(!ticket.isEmpty())mode=pending.getString("mode");show();
            });
        }else ticket="";
        if(ticket.isEmpty()){
            a.row(a.btn("Video + mic",mode.equals("webcamMic"),()->choose("webcamMic")),
                a.btn("Video",mode.equals("webcam"),()->choose("webcam")),
                a.btn("Audio",!video(),()->choose("microphone")));
        }else a.line("Accepted   /   "+label(mode));
        if(video()){
            preview=new TextureView(a);
            a.panel.addView(preview,-1,a.dp(165));
            a.row(a.btn(front?"Front camera":"Rear camera",false,()->{if(!active){front=!front;show();}}),
                a.btn(linked?"Linked mode":"Sync with PC",linked,()->{
                    if(active)return;
                    if(!permitted()){status.setText("Connect and allow recording uploads in desktop Settings.");return;}
                    linked=!linked;show();
                }));
            if(linked)a.line("Start Webcam + Mic on PC first. Keep both cameras fixed, entire body in view. Clap once at the cue, then step and turn. Verify timing and scale in Studio.");
        }else linked=false;
        status=a.line(video()?"Preview before recording. Keep the phone steady.":"Audio only · saved privately on this phone");
        meter=a.text("",13,CYAN);a.add(meter);level=a.progress();level.setVisibility(audio()?0:8);
        toggle=a.btn(video()?"Open preview":"Prepare microphone",true,()->{
            if(active)stop();else if(!prepared)prepare();else if(linked)sync();else begin(null);
        });
        a.add(toggle);a.panel=a.root;
        a.add(a.text("On this phone",20,INK));
        transfer=a.line(uploading?"Transferring…":permitted()?"Originals stay here after verification.":"Offline capture available. Enable recording uploads on the PC to transfer.");
        progress=a.progress();progress.setVisibility(uploading?0:8);
        if(uploading)a.button("Pause transfer",()->interrupt=true);
        File[] list=folder.listFiles((dir,name)->name.matches("[0-9a-f]{32}\\.json"));
        if(list==null||list.length==0)a.line("Your saved takes will appear here.");
        else{
            Arrays.sort(list,Comparator.comparingLong(File::lastModified).reversed());
            for(File file:list)try{item(read(file));}catch(Exception e){a.line("A local take needs recovery. Original retained.");}
        }
    }
    String label(String m){return m.equals("microphone")?"Audio":m.equals("webcam")?"Video":"Video + mic";}
    void choose(String m){if(!active){mode=m;show();}}
    void prepare(){
        List<String> needs=new ArrayList<>();
        if(video())needs.add(Manifest.permission.CAMERA);
        if(audio())needs.add(Manifest.permission.RECORD_AUDIO);
        needs.removeIf(p->a.checkSelfPermission(p)==PackageManager.PERMISSION_GRANTED);
        if(!needs.isEmpty()){a.requestPermissions(needs.toArray(new String[0]),71);return;}
        try{
            if(video()){
                if(!preview.isAvailable())throw new IOException();
                Camera.CameraInfo info=new Camera.CameraInfo();
                int id=0;
                for(;id<Camera.getNumberOfCameras();id++){
                    Camera.getCameraInfo(id,info);
                    if(info.facing==(front?Camera.CameraInfo.CAMERA_FACING_FRONT:Camera.CameraInfo.CAMERA_FACING_BACK))break;
                }
                if(id==Camera.getNumberOfCameras())throw new IOException();
                camera=Camera.open(id);
                int display=a.getWindowManager().getDefaultDisplay().getRotation()*90;
                rotation=(info.orientation+(front?display:-display)+360)%360;
                camera.setDisplayOrientation(front?(360-rotation)%360:rotation);
                Camera.Parameters p=camera.getParameters();
                List<Camera.Size> choices=p.getSupportedVideoSizes();
                if(choices==null)choices=p.getSupportedPreviewSizes();
                Camera.Size size=choices.stream().filter(s->s.width<=1920&&s.height<=1080)
                    .min(Comparator.comparingInt(s->Math.abs(s.width-1280)+Math.abs(s.height-720))).get();
                width=size.width;height=size.height;
                Camera.Size view=p.getSupportedPreviewSizes().stream().min(Comparator.comparingInt(s->
                    Math.abs(s.width*height-s.height*width)+Math.abs(s.width-width))).get();
                p.setPreviewSize(view.width,view.height);
                if(p.getSupportedFocusModes().contains("continuous-video"))p.setFocusMode("continuous-video");
                int[] range=p.getSupportedPreviewFpsRange().stream().filter(r->r[1]<=30000)
                    .max(Comparator.comparingInt(r->r[1]*2+r[0])).get();
                p.setPreviewFpsRange(range[0],range[1]);rate=range[1]/1000;
                camera.setParameters(p);
                float aspect=rotation%180==0?(float)view.width/view.height:(float)view.height/view.width;
                int w=Math.min(preview.getWidth(),(int)(a.dp(365)*aspect));
                LinearLayout.LayoutParams lp=new LinearLayout.LayoutParams(w,(int)(w/aspect));lp.gravity=Gravity.CENTER_HORIZONTAL;
                preview.setLayoutParams(lp);
                camera.setPreviewTexture(preview.getSurfaceTexture());camera.startPreview();
                status.setText(width+" × "+height+"   /   up to "+rate+" fps   /   "+rotation+"°");
            }else{rotation=0;status.setText("Ready for AAC audio");}
            prepared=true;toggle.setText("Start recording");
        }catch(Exception e){release();status.setText("Camera unavailable. Close other camera apps or switch lens.");}
    }
    void permissionResult(int[] results){
        if(results.length==0)return;
        for(int r:results)if(r!=PackageManager.PERMISSION_GRANTED){status.setText("Allow the requested permissions in Android Settings to continue.");return;}
        status.setText("Permission granted. Tap to prepare.");
    }
    void sync(){
        if(!permitted())return;
        int epoch=a.epoch;
        toggle.setEnabled(false);status.setText("Sampling PC clock…");
        a.io.execute(()->{
            try{
                JSONObject best=null;long min=Long.MAX_VALUE;
                for(int i=0;i<5;i++){
                    long now=System.currentTimeMillis(),t=SystemClock.elapsedRealtime();
                    JSONObject sample=a.post("clock",obj());
                    long rtt=SystemClock.elapsedRealtime()-t;
                    if(sample.getString("pc").isEmpty()||Math.abs(System.currentTimeMillis()-now-rtt)>30)throw new IOException();
                    if(rtt<min){best=sample.put("offset",sample.getLong("now")-now-rtt/2).put("uncertainty",rtt/2+1);min=rtt;}
                }
                JSONObject result=best;
                a.ui(()->{if(epoch==a.epoch&&prepared&&a.foreground){toggle.setEnabled(true);begin(result);}});
            }catch(Exception e){a.ui(()->{toggle.setEnabled(true);status.setText("Start the PC webcam in Recorder, check Wi-Fi, then retry.");});}
        });
    }
    File meta(String id){return new File(folder,id+".json");}
    File media(JSONObject data){return new File(folder,data.optString("take")+(data.optString("mode").equals("microphone")?".m4a":".mp4"));}
    JSONObject read(File f)throws Exception{return new JSONObject(new String(new AtomicFile(f).readFully(),"UTF-8"));}
    void save(JSONObject data)throws Exception{
        AtomicFile f=new AtomicFile(meta(data.getString("take")));
        FileOutputStream out=f.startWrite();
        try{out.write(data.toString().getBytes("UTF-8"));f.finishWrite(out);}
        catch(Exception e){f.failWrite(out);throw e;}
    }
    void begin(JSONObject clock){
        long available=folder.getUsableSpace()-100*1024*1024;
        if(available<20*1024*1024){status.setText("Free at least 120 MB on the phone.");return;}
        try{
            a.setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_LOCKED);
            a.getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            take=UUID.randomUUID().toString().replace("-","");
            metadata=obj("take",take,"mode",mode,"lens",video()?(front?"front":"back"):"none","rotation",rotation,
                "ticket",ticket,"offset",clock==null?0:clock.getLong("offset"),"uncertainty",clock==null?0:clock.getLong("uncertainty"),
                "pc",clock==null?"":clock.getString("pc"),"session",clock==null?"":clock.getString("session"));
            recorder=new MediaRecorder();
            if(video()){camera.unlock();recorder.setCamera(camera);}
            if(audio())recorder.setAudioSource(MediaRecorder.AudioSource.MIC);
            if(video())recorder.setVideoSource(MediaRecorder.VideoSource.CAMERA);
            recorder.setOutputFormat(MediaRecorder.OutputFormat.MPEG_4);
            if(video()){
                recorder.setVideoSize(width,height);recorder.setVideoFrameRate(rate);recorder.setVideoEncodingBitRate(6000000);
                recorder.setVideoEncoder(MediaRecorder.VideoEncoder.H264);recorder.setOrientationHint(rotation);
            }
            if(audio()){recorder.setAudioEncodingBitRate(128000);recorder.setAudioSamplingRate(44100);recorder.setAudioEncoder(MediaRecorder.AudioEncoder.AAC);}
            recorder.setMaxFileSize(Math.min(2000000000L,available));recorder.setMaxDuration(14390000);
            recorder.setOutputFile(media(metadata).getAbsolutePath());
            recorder.setOnInfoListener((r,w,x)->{if(active&&(w==800||w==801))stop();});
            recorder.setOnErrorListener((r,w,x)->{if(active)stop();});
            recorder.prepare();
            start=SystemClock.elapsedRealtime();
            metadata.put("started",System.currentTimeMillis()).put("elapsed",start);
            save(metadata);
            recorder.start();active=true;
            if(video())a.scroll.smoothScrollTo(0,Math.max(0,toggle.getTop()-a.dp(310)));toggle.setText("Stop and save");toggle.setBackground(a.shape(0xffff857d,12));tick();
        }catch(Exception e){release();show();status.setText("Recording could not start. Check permissions and available storage.");}
    }
    void tick(){
        if(!active)return;
        long ms=SystemClock.elapsedRealtime()-start;
        int amplitude=0;
        try{if(audio())amplitude=recorder.getMaxAmplitude();}catch(Exception ignored){}
        level.setProgress(100*amplitude/32767);
        status.setText(String.format("REC   %02d:%02d   /   %s",ms/60000,ms/1000%60,label(mode)));
        meter.setText(linked&&ms>=2000&&ms<3500?"CLAP NOW":linked&&ms<2000?"Get ready to clap":amplitude>=32000?"Peak near clipping · move back":audio()?"Mic   "+Math.round(20*Math.log10(Math.max(1,amplitude)/32767.0))+" dBFS":"Video only");
        ticker.postDelayed(this::tick,150);
    }
    void stop(){
        if(!active)return;
        active=false;boolean ok=false;
        try{recorder.stop();ok=true;}catch(Exception ignored){}
        release();ticket="";show();
        status.setText(ok?"Saved locally. Review before sending.":"Interrupted. Original retained for recovery.");
    }
    void release(){
        ticker.removeCallbacksAndMessages(null);prepared=false;
        if(recorder!=null){try{recorder.release();}catch(Exception ignored){}recorder=null;}
        if(camera!=null){try{camera.release();}catch(Exception ignored){}camera=null;}
        a.getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        if(a.getRequestedOrientation()==ActivityInfo.SCREEN_ORIENTATION_LOCKED)a.setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED);
    }
    void pause(){
        if(active)stop();else release();
        if(visible()&&toggle!=null){toggle.setEnabled(true);toggle.setText(video()?"Open preview":"Prepare microphone");}
    }
    void item(JSONObject data)throws Exception{
        File f=media(data);
        a.panel=a.card();
        a.add(a.text(label(data.getString("mode"))+"   /   "+android.text.format.DateFormat.format("MMM d, HH:mm",data.getLong("started")),17,INK));
        boolean done=data.optBoolean("verified"),valid=false;
        MediaMetadataRetriever reader=new MediaMetadataRetriever();
        try{
            reader.setDataSource(f.getPath());
            long ms=Long.parseLong(reader.extractMetadata(9));
            String frames=reader.extractMetadata(32);
            String info=frames==null?"":reader.extractMetadata(18)+" × "+reader.extractMetadata(19)+" · "+String.format("%.1f",Long.parseLong(frames)*1000.0/ms)+" fps · "+data.optInt("rotation")+"°";
            a.line(String.format("%.1f s   /   ",ms/1000.0)+a.size(f.length())+"   "+info);valid=ms>0;
        }catch(Exception e){a.line("Incomplete file · retained locally");}finally{reader.release();}
        a.line((done?"Verified on PC":"Local only")+(data.optString("pc").isEmpty()?"":"   /   Clock ±"+data.optInt("uncertainty")+" ms · verify clap"));
        JSONObject timing=data.optJSONObject("timing");
        if(timing!=null&&!timing.isNull("estimatedMissing"))
            a.line("PC timing   /   "+timing.optInt("packets")+" frames   /   "+timing.optInt("estimatedMissing")+" estimated missing");
        if(valid){
            a.button("Play local take",()->play(f));
            if(permitted()&&!done&&!uploading){
                a.button("Upload to PC",()->upload(data));
                a.button("Reset interrupted upload",()->a.confirm("Discard only the partial upload on the PC? Your phone copy stays here.",()->{
                    if(!active&&!uploading)a.request("discard",obj("take",data.getString("take")),false,r->transfer.setText("Partial upload cleared."));
                }));
            }
            JSONObject p=permitted()?a.state.optJSONObject("input"):null;
            if(done&&p!=null&&p.optString("ticket").equals(data.optString("ticket")))
                a.button("Use in waiting pipeline",()->a.confirm("Send this verified take to the waiting run?",()->a.mutate("deliver",obj("take",data.getString("take"),"ticket",data.getString("ticket"),"confirm",true))));
        }
        if(!uploading&&!active)a.button("Remove local copy",()->a.confirm(done?"Delete only this phone copy?":"No verified receipt. Permanently discard this local take?",()->{
            if(active||uploading)return;
            if(f.exists()&&!f.delete())throw new IOException();
            new AtomicFile(meta(data.getString("take"))).delete();show();
        }));
        a.panel=a.root;
    }
    void play(File file){
        if(active)return;
        VideoView player=new VideoView(a);
        MediaController controls=new MediaController(a);player.setMediaController(controls);
        android.app.AlertDialog dialog=new android.app.AlertDialog.Builder(a).setView(player).setPositiveButton("Close",null).create();
        dialog.setOnDismissListener(v->player.stopPlayback());dialog.show();player.setVideoPath(file.getPath());player.start();
    }
    static String hex(byte[] bytes){
        StringBuilder b=new StringBuilder();for(byte v:bytes)b.append(String.format("%02x",v&255));return b.toString();
    }
    void upload(JSONObject data){
        if(uploading||active||!permitted())return;
        if(!data.optString("ticket").isEmpty()&&
            (a.state.optJSONObject("input")==null||!data.optString("ticket").equals(a.state.optJSONObject("input").optString("ticket")))){
            a.confirm("The original request is unavailable. Upload only to the PC recording library?",()->{data.put("ticket","");save(data);upload(data);});return;
        }
        uploading=true;interrupt=false;show();
        final String owner=a.device;
        a.uploads.execute(()->{
            String message="Transfer paused. Reconnect and tap Upload to resume.";
            try(RandomAccessFile in=new RandomAccessFile(media(data),"r")){
                byte[] buffer=new byte[524288];
                MessageDigest digest=MessageDigest.getInstance("SHA-256");
                for(int n;(n=in.read(buffer))>0;){if(interrupt)throw new IOException();digest.update(buffer,0,n);}
                String sum=hex(digest.digest()),id=data.getString("take");
                data.put("size",in.length()).put("sha",sum);
                if(interrupt||!owner.equals(a.device))throw new IOException();
                JSONObject result=a.post("begin",data);
                long at=result.getLong("at"),size=in.length();in.seek(at);
                while(at<size){
                    if(interrupt||!owner.equals(a.device))throw new IOException();
                    int n=in.read(buffer);if(n<=0)throw new IOException();
                    byte[] chunk=Arrays.copyOf(buffer,n);
                    JSONObject ack=a.post("chunk",obj("take",id,"at",at,"sha",hex(digest.digest(chunk)),"data",Base64.getEncoder().encodeToString(chunk)));
                    if(ack.getLong("at")!=at+n)throw new IOException();
                    at+=n;int percent=(int)(100*at/size);
                    a.ui(()->{transfer.setText("Uploading   "+percent+"%");progress.setProgress(percent);});
                }
                if(interrupt||!owner.equals(a.device))throw new IOException();
                result=a.post("finish",obj("take",id));
                if(!result.getBoolean("verified")||!sum.equals(result.getString("sha")))throw new IOException();
                save(data.put("verified",true).put("timing",result.optJSONObject("timing")));message="Verified on PC. Phone copy retained.";
            }catch(Exception ignored){}
            String notice=message;
            a.ui(()->{uploading=false;if(visible()&&!active){show();transfer.setText(notice);}else Toast.makeText(a,notice,Toast.LENGTH_LONG).show();});
        });
    }
}
