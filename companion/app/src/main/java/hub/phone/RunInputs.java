package hub.phone;

import android.content.Intent;
import android.net.Uri;
import android.widget.*;
import org.json.*;
import java.io.*;
import java.security.MessageDigest;
import java.util.*;
import static hub.phone.Main.obj;

final class RunInputs {
    final Main a;
    final String id,name,revision;
    final JSONArray fields;
    final Map<String,EditText> text=new LinkedHashMap<>();
    final Map<String,String> uploads=new LinkedHashMap<>();
    String node;
    TextView note;
    int epoch;
    volatile boolean sending;
    RunInputs(Main a,String id,String name,JSONObject data)throws Exception{
        this.a=a;this.id=id;this.name=name;revision=data.getString("revision");fields=data.getJSONArray("fields");
    }
    void show()throws Exception{
        a.screen(name);epoch=a.epoch;
        a.line("Changes apply to this run only. Leave blank to keep saved PC values. Other steps and destinations stay unchanged.");
        for(int i=0;i<fields.length();i++){
            JSONObject f=fields.getJSONObject(i);
            String key=f.getString("node"),kind=f.getString("type").replace("Input","");
            a.panel=a.card();a.line((i+1)+" / "+kind+" input · "+f.optInt("connections")+" outgoing connections");
            a.line("Node "+key);
            if(kind.equals("record"))a.line("Wait for a Recorder request during the run.");
            else{
                a.line(f.optBoolean("saved")?"Saved value on PC":"No saved value. Required if used.");
                if(kind.equals("text")){
                    EditText e=a.field("Enter a one-time value");e.setSingleLine(false);e.setMaxLines(8);text.put(key,e);
                    a.button("Load plain text",()->{
                        if(sending)return;
                        node=key;
                        a.startActivityForResult(new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                            .setType("text/plain"),19);
                    });
                }else if(a.scope("inputs")){
                    TextView label=a.line("PNG, JPEG, MP4, WAV, MP3 or M4A · 256 MiB maximum");
                    a.button("Choose and upload",()->{
                        if(sending)return;
                        node=key;note=label;
                        a.startActivityForResult(new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                            .setType(kind.equals("file")?"*/*":kind+"/*"),18);
                    });
                    a.button("Clear selection",()->{if(!sending){uploads.remove(key);label.setText("Using PC default");}});
                }else a.line("Allow pipeline file uploads in desktop Settings to replace this file.");
            }
            a.panel=a.root;
        }
        a.button("Review run",this::review);
    }
    void importText(Uri uri){
        if(uri==null||!"content".equals(uri.getScheme())||epoch!=a.epoch||!text.containsKey(node)||sending)return;
        EditText field=text.get(node);sending=true;
        a.io.execute(()->{
            try(InputStream in=a.getContentResolver().openInputStream(uri)){
                ByteArrayOutputStream bytes=new ByteArrayOutputStream();
                byte[] buffer=new byte[4096];
                for(int n;(n=in.read(buffer))>0;){
                    if(n+bytes.size()>65536)throw new IOException();
                    bytes.write(buffer,0,n);
                }
                String value=PlainText.decode(bytes.toByteArray());
                a.ui(()->{sending=false;if(epoch==a.epoch)field.setText(value);});
            }catch(Exception ex){a.ui(()->{sending=false;a.banner.setText("Choose UTF-8 plain text up to 64 KiB.");});}
        });
    }
    void review()throws Exception{
        if(sending){a.banner.setText("Wait for the upload");return;}
        JSONArray values=new JSONArray();int bytes=0;
        for(String k:text.keySet()){
            String v=text.get(k).getText().toString();
            if(!v.trim().isEmpty()){
                bytes+=v.getBytes("UTF-8").length;
                values.put(obj("node",k,"text",v));
            }
        }
        for(String k:uploads.keySet())values.put(obj("node",k,"upload",uploads.get(k)));
        JSONObject body=obj("id",id,"revision",revision,"values",values);
        if(bytes>65536||values.length()>24){a.banner.setText("Use up to 24 replacements and 64 KiB of UTF-8 text in total.");return;}
        a.request("prepare",body,false,r->{
            if(!r.getBoolean("ready")){a.banner.setText("Check required inputs, desktop validation and run permissions.");return;}
            a.confirm((r.optBoolean("paid")?"May send inputs to cloud services and incur charges. ":"")+
                "Run "+name+" with "+values.length()+" replacements and remaining saved values?",
                ()->a.mutate("launch",obj("id",id,"revision",revision,"prepared",r.getString("prepared"),"confirm",true)));
        });
    }
    void select(Uri uri){
        if(uri==null||!"content".equals(uri.getScheme())||epoch!=a.epoch||node==null||sending)return;
        sending=true;uploads.remove(node);note.setText("Checking selection...");
        Session session=Session.current;
        a.uploads.execute(()->{
            try{
                String mime=a.getContentResolver().getType(uri);
                if("audio/x-wav".equals(mime))mime="audio/wav";
                if("audio/x-m4a".equals(mime))mime="audio/mp4";
                MessageDigest digest=MessageDigest.getInstance("SHA-256");
                byte[] buf=new byte[524288];long total=0;
                try(InputStream in=a.getContentResolver().openInputStream(uri)){
                    for(int n;(n=in.read(buf))>0;){
                        if((total+=n)>268435456||a.epoch!=epoch)throw new IOException();
                        digest.update(buf,0,n);
                    }
                }
                if(session==null||session!=Session.current)throw new IOException();
                JSONObject start=a.post("inputBegin",obj("id",id,"node",node,"revision",revision,"mime",mime,"sha",Recorder.hex(digest.digest()),"size",total));
                String upload=start.getString("upload");long at=start.getLong("at");
                try(DataInputStream in=new DataInputStream(a.getContentResolver().openInputStream(uri))){
                    for(long left=at;left>0;){int n=in.read(buf,0,(int)Math.min(left,buf.length));if(n<=0)throw new IOException();left-=n;}
                    while(at<total){
                        if(session!=Session.current||epoch!=a.epoch)throw new IOException();
                        byte[] part=new byte[(int)Math.min(total-at,buf.length)];in.readFully(part);
                        JSONObject reply=a.post("inputChunk",obj("upload",upload,"at",at,"sha",Recorder.hex(digest.digest(part)),"data",Base64.getEncoder().encodeToString(part)));
                        at+=part.length;if(reply.getLong("at")!=at)throw new IOException();
                        String msg="Uploaded "+a.size(at)+" of "+a.size(total);a.ui(()->note.setText(msg));
                    }
                }
                if(!start.optBoolean("ready"))a.post("inputFinish",obj("upload",upload));
                a.ui(()->{uploads.put(node,upload);note.setText("Verified phone selection");sending=false;});
            }catch(Exception e){a.ui(()->{sending=false;note.setText("Upload incomplete. Check format and permission. Choose the same file to resume.");});}
        });
    }
}
