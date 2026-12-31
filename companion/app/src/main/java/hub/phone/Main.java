package hub.phone;

import android.app.*;
import android.graphics.drawable.GradientDrawable;
import android.graphics.Typeface;
import android.content.res.Configuration;
import android.graphics.Color;
import android.os.*;
import android.content.*;
import android.net.Uri;
import android.view.*;
import android.widget.*;
import android.graphics.BitmapFactory;
import com.google.mlkit.vision.codescanner.GmsBarcodeScanning;
import org.json.*;
import java.util.concurrent.Executors;
import java.util.concurrent.ExecutorService;
import java.io.*;
import java.util.zip.*;
import java.security.MessageDigest;
import java.util.Base64;

public class Main extends Activity {
    final ExecutorService io=Executors.newSingleThreadExecutor(),uploads=Executors.newSingleThreadExecutor();
    long detail;
    LinearLayout panel;
    TextView banner;
    Credentials keys;
    Pinned client;
    String device,secret,pendingId,code="";
    long seq;

    volatile boolean connected;
    boolean foreground,home;
    JSONObject state;
    interface Task { void run() throws Exception; }
    interface Result { void accept(JSONObject data)throws Exception; }

    static JSONObject obj(Object... kv)throws JSONException{
        JSONObject o=new JSONObject();
        for(int i=0;i<kv.length;i+=2)o.put((String)kv[i],kv[i+1]);
        return o;
    }
    void ui(Task t){
        runOnUiThread(()->{if(!isDestroyed())try{t.run();}catch(Exception e){banner.setText("Unable to display this item.");}});
    }
    void action(Task t){
        try{t.run();}catch(Exception e){banner.setText("Check the invitation or device storage.");}
    }
    static final int BG=0xff08111d,CARD=0xff0d1929,EDGE=0xff23374a,INK=0xffeff6ff,MUTED=0xffa8bed3,CYAN=0xff62ebe1;
    ScrollView scroll;
    LinearLayout nav,root;
    Recorder recorder;
    RunInputs form;
    Viewer viewer;
    void stopViewer(){if(viewer!=null){viewer.close();viewer=null;}}
    String tab="Home",filter="",media="outputs";
    int page;
    volatile int epoch;
    final java.util.Map<String,Integer> positions=new java.util.HashMap<>();
    TextView runLabel,downloadLabel,resources;
    Button cancelRun,cancelModel,answer;
    ProgressBar runProgress,downloadProgress;
    int dp(int n){return Math.round(n*getResources().getDisplayMetrics().density);}
    GradientDrawable shape(int color,int radius){
        GradientDrawable g=new GradientDrawable();g.setColor(color);g.setCornerRadius(dp(radius));
        if(color!=CYAN)g.setStroke(dp(1),EDGE);return g;
    }
    LinearLayout box(boolean horizontal){
        LinearLayout b=new LinearLayout(this);b.setOrientation(horizontal?0:1);b.setGravity(Gravity.CENTER_VERTICAL);return b;
    }
    void add(View v){
        LinearLayout.LayoutParams p=new LinearLayout.LayoutParams(-1,-2);p.bottomMargin=dp(10);panel.addView(v,p);
    }
    LinearLayout card(){
        LinearLayout b=box(false);b.setBackground(shape(CARD,18));b.setPadding(dp(15),dp(14),dp(15),dp(6));add(b);return b;
    }
    TextView text(String value,int sp,int color){
        TextView t=new TextView(this);t.setText(value);t.setTextSize(sp);t.setTextColor(color);
        t.setLineSpacing(dp(2),1);t.setPadding(0,0,0,dp(8));
        if(sp>=17)t.setTypeface(Typeface.create("sans-serif-medium",0));return t;
    }
    TextView line(String s){TextView t=text(s,15,MUTED);add(t);return t;}
    Button btn(String title,boolean primary,Task task){
        Button b=new Button(this);b.setText(title);b.setAllCaps(false);b.setTextSize(14);b.setMinHeight(dp(48));
        b.setMinimumWidth(0);b.setMinWidth(0);b.setPadding(dp(8),dp(6),dp(8),dp(6));
        b.setBackground(shape(primary?CYAN:0xff14283b,13));b.setTextColor(primary?BG:CYAN);
        b.setOnClickListener(v->{b.setAlpha(.65f);b.postDelayed(()->b.setAlpha(1),160);action(task);});return b;
    }
    void button(String title,Task task){add(btn(title,false,task));}
    void row(View... views){
        LinearLayout r=box(true);
        for(View v:views){LinearLayout.LayoutParams p=new LinearLayout.LayoutParams(0,-2,1);if(r.getChildCount()>0)p.leftMargin=dp(6);r.addView(v,p);}
        add(r);
    }
    ProgressBar progress(){
        ProgressBar b=new ProgressBar(this,null,android.R.attr.progressBarStyleHorizontal);
        b.setProgressTintList(android.content.res.ColorStateList.valueOf(CYAN));b.setMax(100);add(b);return b;
    }
    EditText field(String hint){
        EditText e=new EditText(this);e.setHint(hint);e.setSingleLine();e.setSaveEnabled(false);
        e.setBackground(shape(CARD,12));e.setTextSize(16);e.setTextColor(INK);e.setHintTextColor(MUTED);
        e.setPadding(dp(14),dp(12),dp(14),dp(12));add(e);return e;
    }
    void screen(String title){
        stopViewer();epoch++;panel=root;panel.removeAllViews();home=false;scroll.scrollTo(0,0);
        add(text(title,27,INK));
    }
    void navStyle(){
        for(int i=0;i<nav.getChildCount();i++){
            Button b=(Button)nav.getChildAt(i);boolean selected=b.getText().toString().equals(tab);
            b.setTextColor(selected?CYAN:MUTED);b.setBackgroundColor(selected?0xff11343f:CARD);
            b.setSelected(selected);
        }
    }
    void go(String next)throws Exception{
        if(recorder.active){banner.setText("Stop recording before leaving");return;}
        if(recorder.uploading&&next.equals("Settings")){banner.setText("Pause upload to change connection");return;}
        positions.put(tab,scroll.getScrollY());recorder.release();tab=next;epoch++;navStyle();
        if(!next.equals("Recorder")&&state==null){if(connected)connect();else landing();return;}
        switch(next){
            case "Home" -> dashboard();
            case "Pipelines" -> list("pipelines",filter,page);
            case "Media" -> {if(scope("media"))list(media,"",0);else{screen("Media");line("Media access requires desktop approval.");}}
            case "Tools" -> list("tools","",0);
            case "Recorder" -> recorder.show();
            default -> settings();
        }
    }
    void toggle(String label,String key){
        CheckBox box=new CheckBox(this);box.setText(label);box.setTextColor(INK);
        box.setChecked(keys.prefs.getBoolean(key,true));
        box.setOnCheckedChangeListener((v,on)->{
            keys.prefs.edit().putBoolean(key,on).apply();
            if(key.equals("background")&&Session.current!=null){
                Session.current.limited=false;Session.current.configure();
            }
        });add(box);
    }
    String shownHistory="";
    void history(long event)throws Exception{
        recorder.release();tab="History";navStyle();detail=event;
        screen(event==0?"Job history":"Job details");
        shownHistory=keys.prefs.getString("history","[]");
        JSONArray rows=new JSONArray(shownHistory);
        if(event>0)button("All jobs",()->history(0));
        else button(connected?"Overview":"Back",()->go("Home"));
        if(state==null||Session.current==null||!"Online".equals(Session.current.message))line("Last known status on this phone");
        long cursor=keys.prefs.getLong("cursor",0);
        if(event==0&&state!=null&&cursor>state.optLong("ack"))
            button("Mark all read",()->request("ack",obj("cursor",cursor),true,r->{
                if(state!=null){state.put("ack",r.getLong("ack"));if(tab.equals("History"))history(detail);}
            }));
        boolean found=false;
        for(int i=0;i<rows.length();i++){
            JSONObject item=rows.getJSONObject(i);
            long id=item.optLong("eventId");
            if(event>0&&event!=id)continue;
            found=true;panel=card();
            String kind=item.getString("kind"),status=item.getString("status");
            add(text(item.optString("name",Delivery.title(kind))+" / "+status,18,INK));
            if(status.equals("running")){
                if(item.has("percent")){progress().setProgress(item.optInt("percent"));line(item.optInt("percent")+"%");}
                if(item.has("receivedBytes"))line(size(item.optLong("receivedBytes"))+" received");
            }
            if(item.has("issue"))line(item.optString("issue"));
            line(java.text.DateFormat.getDateTimeInstance().format(new java.util.Date(item.getLong("time"))));
            line("Job "+item.getString("id"));
            if(item.has("version"))line("Installed version "+item.getString("version"));
            if(status.equals("failed")&&!item.has("issue"))line("Check the error on the PC before trying again.");
            if(status.equals("interrupted"))line("The final result is unknown. Check the PC before resubmitting.");
            if(event==0&&id>0)button("View job",()->history(id));
            if(event>0&&state!=null){
                if(kind.equals("pipeline")){
                    if(status.equals("completed")&&scope("media"))button("View run outputs",()->{tab="Media";navStyle();list("runOutputs",item.getString("id"),0);});
                    button("Pipelines",()->go("Pipelines"));
                }else button("Tools",()->go("Tools"));
            }
            panel=root;
        }
        if(!found)line(event>0?"This job is no longer in recent history.":"No recent phone jobs.");
    }
    void settings()throws Exception{
        screen("Connection");
        line(client.endpoint);line("Permissions  /  "+state.optJSONArray("scopes").join(" · "));
        line("Manage recording uploads and other permissions in desktop Settings.");
        toggle("Stay connected in background","background");
        for(String k:Monitor.KINDS)toggle(Delivery.title(k)+" alerts",k);
        if(!getSystemService(NotificationManager.class).areNotificationsEnabled()){
            line("Notifications are off. Job history is still saved.");
            button("Notification settings",()->startActivity(new Intent(android.provider.Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                .putExtra(android.provider.Settings.EXTRA_APP_PACKAGE,getPackageName())));
        }
        button("Job history",()->history(0));
        button("Disconnect",this::landing);
        button("Unpair",()->confirm("Revoke this phone and erase its key?",()->request("unpair",obj(),true,r->forget())));
    }
    @Override public void onBackPressed(){
        if(recorder.active){confirm("Stop and keep this take?",recorder::stop);return;}
        if(!tab.equals("Home")){action(()->go("Home"));return;}
        super.onBackPressed();
    }
    void confirm(String question,Task t){
        new AlertDialog.Builder(this).setMessage(question).setNegativeButton("Cancel",null)
          .setPositiveButton("Confirm",(d,i)->action(t)).show();
    }
    @Override public void onCreate(Bundle saved){
        super.onCreate(saved);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        getWindow().setStatusBarColor(BG);getWindow().setNavigationBarColor(CARD);
        scroll=new ScrollView(this);scroll.setClipToPadding(false);
        LinearLayout container=box(false);container.setGravity(Gravity.TOP);container.setBackgroundColor(BG);
        container.setOnApplyWindowInsetsListener((v,i)->{v.setPadding(i.getSystemWindowInsetLeft(),i.getSystemWindowInsetTop(),i.getSystemWindowInsetRight(),i.getSystemWindowInsetBottom());return i;});
        LinearLayout top=box(true);top.setPadding(dp(16),dp(6),dp(12),dp(6));
        ImageView icon=new ImageView(this);icon.setImageResource(hub.phone.R.drawable.hub);top.addView(icon,dp(36),dp(36));
        banner=text("Local AI Hub",13,CYAN);banner.setPadding(dp(8),0,dp(5),0);top.addView(banner,new LinearLayout.LayoutParams(0,-2,1));
        top.addView(btn("Settings",false,()->go("Settings")));container.addView(top);
        panel=root=box(false);root.setGravity(Gravity.TOP);root.setPadding(dp(18),dp(14),dp(18),dp(20));
        scroll.addView(root);container.addView(scroll,new LinearLayout.LayoutParams(-1,0,1));
        nav=box(true);nav.setBackgroundColor(CARD);
        String[] tabs={"Home","Pipelines","Media","Recorder","Tools"};
        int[] icons={android.R.drawable.ic_menu_view,android.R.drawable.ic_media_play,android.R.drawable.ic_menu_gallery,android.R.drawable.ic_menu_camera,android.R.drawable.ic_menu_manage};
        for(int i=0;i<tabs.length;i++){
            String title=tabs[i];Button b=btn(title,false,()->go(title));b.setTextSize(12);b.setPadding(0,dp(6),0,dp(6));
            android.graphics.drawable.Drawable glyph=getDrawable(icons[i]).mutate();glyph.setBounds(0,0,dp(22),dp(22));glyph.setTint(MUTED);
            b.setCompoundDrawables(null,glyph,null,null);b.setCompoundDrawablePadding(dp(4));nav.addView(b,new LinearLayout.LayoutParams(0,-2,1));
        }
        container.addView(nav);setContentView(container);navStyle();recorder=new Recorder(this);
        try{
            keys=new Credentials(this);
            String value=keys.read();
            if(value!=null){
                JSONObject stored=new JSONObject(value);
                client=new Pinned(stored.getString("server"));
                device=stored.getString("device");secret=stored.getString("secret");
                seq=keys.prefs.getLong("seq",0);
            }
            if(Session.current==null)landing();else connect();
        }catch(Exception e){line("Cannot open protected pairing.");button("Reset local pairing",this::forget);}
    }
    void landing(){
        if(Session.current!=null){Session.current.disconnect("Disconnected");return;}
        offline(client==null?"Offline":"Paired / Offline");
    }
    void offline(String reason){
        connected=false;state=null;banner.setText(reason);
        if(tab.equals("Recorder")&&(recorder.active||recorder.uploading))return;
        if(recorder!=null)recorder.release();
        tab="Home";navStyle();
        screen("Local AI Hub");button("Record on this phone",()->go("Recorder"));
        if(client!=null){
            line(client.endpoint);
            button("Connect",this::connect);
            button("Job history",()->history(0));
            button("Forget phone key",()->confirm("Also revoke this device on the PC. Forget locally?",this::forget));
            return;
        }
        line("On your PC, open Settings › Android companion. Enable HTTPS and choose Pair a phone.");
        EditText entry=field("Manual invitation");
        entry.setInputType(0x81);
        button("Scan desktop QR",()->GmsBarcodeScanning.getClient(this).startScan()
          .addOnSuccessListener(result->action(()->pair(result.getRawValue())))
          .addOnFailureListener(err->banner.setText("Scanner unavailable. Use manual entry.")));
        button("Use invitation",()->pair(entry.getText().toString()));
    }
    void forget()throws Exception{
        if(Session.current!=null)Session.current.disconnect("Disconnected");
        getSystemService(NotificationManager.class).cancelAll();
        connected=false;keys.clear();client=null;device=secret=null;seq=0;code="";landing();
    }
    void pair(String invite)throws Exception{
        Pinned target=new Pinned(invite);
        device=Pinned.random();secret=Pinned.random();
        String proof=Pinned.proof(secret);
        String name=Build.MODEL.replaceAll("[^A-Za-z0-9 ()_-]"," ");
        JSONObject data=obj("challenge",target.challenge,"proof",proof,"device",device,"name",name);
        screen("Requesting approval");
        io.execute(()->{
            try{
                target.post("pair",data.toString(),device,secret);
                keys.save(obj("server","1|"+target.endpoint+"|"+target.pin+"|"+Pinned.random(),"device",device,"secret",secret).toString());
                ui(()->{client=target;code=proof.substring(0,8);connect();});
            }catch(Exception e){ui(()->{landing();banner.setText("Pairing failed. Check Wi-Fi and request a fresh invitation.");});}
        });
    }
    void connect(){
        tab="Home";navStyle();
        if(Session.current==null)Session.current=new Session(this);
        connected=true;
        code=Session.current.code;
        screen(code.isEmpty()?"Connecting":"Match on desktop  "+code);
        button("Disconnect",this::landing);
        if(foreground)Session.current.attach(this);
    }
    @Override public void onRequestPermissionsResult(int code,String[] permissions,int[] results){
        super.onRequestPermissionsResult(code,permissions,results);
        if(code==71&&tab.equals("Recorder"))recorder.permissionResult(results);
    }
    @Override protected void onResume(){
        super.onResume();foreground=true;
        if(Session.current!=null)Session.current.attach(this);
        else if(connected)offline(Session.lastReason);
        showIntent();
    }
    @Override protected void onNewIntent(Intent intent){
        super.onNewIntent(intent);setIntent(intent);if(foreground)showIntent();
    }
    void showIntent(){
        long event=getIntent().getLongExtra("event",0);
        if(event<=0||keys==null)return;
        getIntent().removeExtra("event");
        if(recorder.active||recorder.uploading){banner.setText("Finish the take or upload before opening history.");return;}
        action(()->history(event));
    }
    @Override protected void onPause(){
        foreground=false;stopViewer();recorder.pause();
        if(Session.current!=null)Session.current.detach(this);
        super.onPause();
    }
    @Override protected void onDestroy(){
        if(isFinishing()&&Session.current!=null&&!Session.current.background())Session.current.disconnect("Disconnected");
        connected=false;io.shutdownNow();uploads.shutdownNow();super.onDestroy();
    }
    void poll(){if(Session.current!=null)Session.current.poll();}
    void render(Session s){
        banner.setText(s.message+(s.limited?" / Foreground only":""));
        if(s.snapshot==null)return;
        action(()->{
            boolean first=state==null;state=s.snapshot;code="";
            seq=Math.max(seq,state.getLong("seq"));
            if(first&&tab.equals("Home"))dashboard();else if(home)updateHome();else if(tab.equals("Recorder"))recorder.refresh();
            else if(tab.equals("History")&&!shownHistory.equals(keys.prefs.getString("history","[]")))history(detail);
            if(Build.VERSION.SDK_INT>=33&&!keys.prefs.getBoolean("asked",false)&&!recorder.active&&tab.equals("Home")){
                keys.prefs.edit().putBoolean("asked",true).apply();
                requestPermissions(new String[]{android.Manifest.permission.POST_NOTIFICATIONS},72);
            }
        });
    }
    JSONObject post(String route,JSONObject body)throws Exception{
        if(!connected||Session.current==null||Thread.currentThread().isInterrupted())throw new IOException();
        // Android JSONStringer may escape every base64 slash, inflating a full chunk.
        String payload=body.toString();
        if(route.equals("chunk")||route.equals("inputChunk"))payload=payload.replace("\\/","/");
        return new JSONObject(client.post(route,payload,device,secret));
    }
    void request(String route,JSONObject args,boolean mutation,Result callback){
        if(!connected||(mutation&&recorder.active))return;
        Session session=Session.current;int origin=epoch;
        if(mutation){
            if(!keys.prefs.edit().putLong("seq",++seq).commit())return;
            try{args.put("seq",seq);}catch(Exception e){return;}
        }
        banner.setText("Working…");
        io.execute(()->{
            try{
                if(session==null||session!=Session.current)return;
                JSONObject result=post(route,args);
                ui(()->{
                    if(!connected||session!=Session.current||(!mutation&&origin!=epoch))return;
                    banner.setText("Local AI Hub  /  Online");
                    callback.accept(result);
                });
            }catch(Exception e){
                ui(()->{
                    if(!connected||session!=Session.current||(!mutation&&origin!=epoch))return;
                    if(java.util.Arrays.asList("outputs","recordings","pipelines","models","tools").contains(route)){
                        screen(tab);line("Cannot load this view. Check the PC connection and permissions.");
                        button("Retry",()->go(tab));
                    }
                    Toast.makeText(this,route.equals("preview")?"Cannot read this frame. Refresh media or save the original.":"Request failed. Check permissions and desktop status.",Toast.LENGTH_LONG).show();
                    banner.setText(e instanceof Pinned.Failure f?
                      switch(f.code){case 403->"Waiting for approval or access denied";case 409->"Already submitted. Check status.";case 429->"Rate limited. Please wait.";default->"Unavailable. Check desktop or refresh.";}
                      :"Connection failed. Check Wi-Fi, certificate and PC.");
                });
            }
        });
    }
    boolean scope(String name){return state.optJSONArray("scopes").toString().contains("\""+name+"\"");}
    void mutate(String route,JSONObject args){
        if(recorder.active)return;
        int source=epoch;
        request(route,args,true,r->{if(source==epoch&&!recorder.active)dashboard();poll();});
    }
    void dashboard()throws Exception{
        tab="Home";navStyle();screen("Overview");home=true;
        panel=card();add(text("CONNECTED PC",12,CYAN));add(text(state.optString("gpu","Local AI Hub"),20,INK));
        resources=line("");panel=root;
        panel=card();add(text("PIPELINE",12,CYAN));runLabel=line("");runProgress=progress();
        cancelRun=btn("Cancel run",false,()->{
            String id=state.getJSONObject("run").getString("id");
            confirm("Cancel this run?",()->mutate("cancel",obj("id",id)));
        });add(cancelRun);
        answer=btn("Record requested take",true,()->go("Recorder"));add(answer);panel=root;
        panel=card();add(text("MODEL TRANSFER",12,CYAN));downloadLabel=line("");downloadProgress=progress();
        cancelModel=btn("Cancel download",false,()->mutate("stopDownload",obj("id",state.getJSONObject("download").getString("id"))));add(cancelModel);panel=root;
        row(btn("New take",true,()->go("Recorder")),btn("Browse media",false,()->go("Media")));
        button("Job history",()->history(0));
        updateHome();
    }
    void updateHome(){
        resources.setText(state.optInt("vram")+" MB VRAM    /    "+state.optInt("ram")+" MB RAM");
        JSONObject r=state.optJSONObject("run"),j=state.optJSONObject("download");
        runLabel.setText(r==null?"Ready for a saved pipeline":r.optString("name")+"\n"+r.optString("status")+"   ·   "+r.optInt("done")+" of "+r.optInt("total")+" steps");
        runProgress.setProgress(r==null?0:100*r.optInt("done")/Math.max(1,r.optInt("total")));
        cancelRun.setVisibility(r!=null&&r.optBoolean("cancel")?0:8);
        answer.setVisibility(state.optJSONObject("input")!=null?0:8);
        downloadLabel.setText(j==null?"No active download":j.optString("status")+"   ·   "+j.optInt("percent")+"%");
        downloadProgress.setProgress(j==null?0:j.optInt("percent"));
        cancelModel.setVisibility(j!=null&&"downloading".equals(j.optString("status"))?0:8);
    }
    @Override public void onConfigurationChanged(Configuration c){
        super.onConfigurationChanged(c);
        if(tab.equals("Recorder")&&!recorder.active)recorder.show();
    }
    void list(String route,String filter,int offset)throws Exception{
        if(route.equals("pipelines")){this.filter=filter;page=offset;}
        boolean isMedia=route.equals("runOutputs")||route.equals("outputs")||route.equals("recordings");
        if(isMedia)media=route.equals("runOutputs")?"outputs":route;
        if(isMedia||route.equals("tools")||route.equals("models")||route.equals("pipelines")){
            screen(isMedia?"Media":tab);ProgressBar loading=progress();loading.setIndeterminate(true);
            line("Loading from PC…");
        }
        JSONObject a=obj("offset",offset);
        if(route.equals("tools"))a=obj();
        if(route.equals("runOutputs"))a.put("id",filter);
        if(route.equals("models"))a.put("toolId",filter);
        if(route.equals("pipelines"))a.put("query",filter);
        request(route,a,false,r->{
            screen(isMedia?"Media":route.substring(0,1).toUpperCase()+route.substring(1));
            if(isMedia){
                if(!scope("media")){line("Media access requires desktop approval.");return;}
                row(btn("Outputs",media.equals("outputs"),()->list("outputs","",0)),btn("Recordings",media.equals("recordings"),()->list("recordings","",0)));
            }
            if(route.equals("models"))button("All tools",()->go("Tools"));
            if(route.equals("pipelines")&&!scope("run"))line("Read only. Enable Run when pairing to start pipelines.");
            if(route.equals("pipelines")){
                EditText query=field("Pipeline name");query.setText(filter);
                button("Search",()->list(route,query.getText().toString(),0));
            }
            if(route.equals("tools")){
                line("Blender and Godot need separate PC permissions. Use the desktop for interactive setup, elevation, license review, updates or other tools.");

                JSONArray supported=r.optJSONArray("managed");
                if(supported!=null)for(int m=0;m<supported.length();m++){
                    JSONObject target=supported.getJSONObject(m);
                    String tool=target.getString("id"),title=target.getString("name");
                    line(title+" / "+target.optString("status"));
                    if(!target.optBoolean("eligible",true))continue;
                    button("Install "+title,()->request("toolCheck",obj("toolId",tool),false,check->{
                        if(check.has("reason")){new AlertDialog.Builder(this).setMessage(check.getString("reason")).setPositiveButton("OK",null).show();return;}
                        confirm("Install "+title+" on the PC using its default drive? Requires "+size(check.getLong("bytes"))+
                            ". Free space: "+size(check.getLong("free"))+(check.optBoolean("low")?". Warning: low disk space.":"."),
                            ()->mutate("toolInstall",obj("toolId",tool,"revision",check.getString("revision"),"confirm",true)));
                    }));
                }
            }
            JSONArray rows=r.getJSONArray("items");
            if(rows.length()==0)line("No items here");
            for(int i=0;i<rows.length();i++){
                JSONObject row=rows.getJSONObject(i);
                String name=row.optString("name"),id=row.optString("id");
                panel=card();
                switch(route){
                    case "pipelines" -> {
                        add(text(row.optInt("nodes")+" STEPS",12,CYAN));
                        if(scope("run"))button(name+"   ›",()->request("validate",obj("id",id),false,v->{
                            form=new RunInputs(this,id,name,v);form.show();
                        }));else line(name);
                    }
                    case "tools" -> {
                        add(text(name,18,INK));add(text(row.optString("status"),13,CYAN));
                        JSONArray sources=row.getJSONArray("sources");
                        if(sources.length()>0)button("Installed models",()->list("models",id,0));
                        if(scope("models"))for(int j=0;j<sources.length();j++){
                            String source=sources.getString(j);
                            button("Browse "+source,()->catalog(id,source));
                        }
                    }
                    case "models" -> line(name+" · "+size(row.optLong("bytes")));
                    default -> {
                        add(text(name,17,INK));
                        if(row.optDouble("seconds",0)>0)line(String.format("%.1f s   /   %s   /   %s",row.getDouble("seconds"),size(row.optLong("bytes")),row.optString("mode")));
                        if(row.optBoolean("preview")&&i<4)thumbnail(id);
                        if(row.optBoolean("preview"))button("View still frame",()->request("preview",obj("id",id),false,p->{
                            byte[] bytes=Base64.getDecoder().decode(p.getString("data"));
                            ImageView image=new ImageView(this);image.setImageBitmap(BitmapFactory.decodeByteArray(bytes,0,bytes.length));
                            new AlertDialog.Builder(this).setView(image).show();
                        }));
                        if(row.optBoolean("available")&&Viewer.supports(name))button(Viewer.action(name),()->{
                            stopViewer();viewer=new Viewer(this);viewer.open(id,name);
                        });
                        if(row.optBoolean("available"))button("Save to phone",()->{
                            pendingId=id;
                            startActivityForResult(new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                                .setType("application/octet-stream").putExtra(Intent.EXTRA_TITLE,name),17);
                        });
                    }
                }
                panel=root;
            }
            int y=positions.getOrDefault(tab,0);positions.remove(tab);
            scroll.post(()->scroll.scrollTo(0,y));
            if(offset>0)button("Previous",()->list(route,filter,offset-20));
            if(r.optInt("next",-1)>=0)button("Next",()->list(route,filter,r.getInt("next")));
        });
    }
    void thumbnail(String id){
        ImageView image=new ImageView(this);image.setScaleType(ImageView.ScaleType.CENTER_CROP);
        image.setContentDescription("Still frame");image.setBackground(shape(BG,10));
        panel.addView(image,-1,dp(142));int version=epoch;
        io.execute(()->{
            if(!connected||version!=epoch)return;
            try{
                byte[] b=Base64.getDecoder().decode(post("preview",obj("id",id)).getString("data"));
                android.graphics.Bitmap bitmap=BitmapFactory.decodeByteArray(b,0,b.length);
                ui(()->{if(epoch==version)image.setImageBitmap(bitmap);});
            }catch(Exception e){ui(()->image.setVisibility(8));}
        });
    }
    String size(long bytes){return bytes<=0?"Size unknown":String.format("%.1f MB",bytes/1048576.0);}
    void catalog(String tool,String source){
        screen(source);button("All tools",()->go("Tools"));EditText query=field("Model keyword");
        button("Search online",()->request("search",obj("toolId",tool,"source",source,"query",query.getText().toString()),false,r->{
            screen("Search results");button("New search",()->catalog(tool,source));
            JSONArray items=r.getJSONArray("items");
            if(items.length()==0)line("No matches");
            for(int i=0;i<items.length();i++){
                JSONObject m=items.getJSONObject(i);
                line(m.optString("name")+" · "+m.optString("fit"));
                if(m.optBoolean("blocked")){line("Unavailable or installed");continue;}
                JSONArray choices=m.getJSONArray("choices");
                if(choices.length()==0)choice(m,m,-1);
                for(int j=0;j<choices.length();j++){
                    JSONObject c=choices.getJSONObject(j);
                    if(!c.optBoolean("disabled"))choice(m,c,c.getInt("index"));
                }
            }
        }));
    }
    void choice(JSONObject m,JSONObject c,int index){
        button(c.optString("name")+" · "+size(c.optLong("bytes"))+" "+c.optString("fit"),()->{
            JSONObject a=obj("selectionId",m.getString("selectionId"),"choiceIndex",index);
            request("check",a,false,r->{
                if(r.optBoolean("blocked")){line("Blocked by desktop preflight");return;}
                boolean low=r.getBoolean("low");
                String license=r.optString("license");
                confirm((low?"Low disk space. ":"")+"Download "+m.optString("name")+" to PC?\nRequired "+size(r.optLong("bytes"))+
                  " · Free "+size(r.optLong("free"))+"\nLicense · "+(license.isEmpty()?"Unspecified":license)+"\nConfirm only if you have reviewed and accept the terms.",
                  ()->mutate("install",a.put("confirm",true).put("lowDiskConfirmed",low)));
            });
        });
    }
    @Override protected void onActivityResult(int request,int result,Intent data){
        super.onActivityResult(request,result,data);
        if(request==19&&result==RESULT_OK&&data!=null&&form!=null){form.importText(data.getData());return;}
        if(request==18&&result==RESULT_OK&&data!=null&&form!=null){form.select(data.getData());return;}
        if(request!=17||result!=RESULT_OK||data==null||pendingId==null)return;
        Uri uri=data.getData();String id=pendingId;
        io.execute(()->{
            try{
                JSONObject response=post("files",obj("id",id));
                JSONArray files=response.getJSONArray("files");
                try(OutputStream raw=getContentResolver().openOutputStream(uri,"wt");
                    ZipOutputStream zip=response.getBoolean("zip")?new ZipOutputStream(raw):null){
                    if(zip!=null)zip.setLevel(0);
                    for(int i=0;i<files.length();i++){
                        JSONObject file=files.getJSONObject(i);
                        String name=file.getString("name");
                        if(zip!=null){
                            if(name.contains("..")||name.startsWith("/")||name.contains("\\")||name.contains(":"))throw new IOException();
                            zip.putNextEntry(new ZipEntry(name));
                        }
                        transfer(file,zip==null?raw:zip);
                        if(zip!=null)zip.closeEntry();
                    }
                }
                ui(()->Toast.makeText(this,"Saved",Toast.LENGTH_LONG).show());
            }catch(Exception e){ui(()->Toast.makeText(this,"Transfer failed. Discard the incomplete file.",Toast.LENGTH_LONG).show());}
        });
    }
    void transfer(JSONObject file,OutputStream out)throws Exception{
        if(file.has("inline")){out.write(file.getString("inline").getBytes("UTF-8"));return;}
        long offset=0,total=-1;
        MessageDigest digest=MessageDigest.getInstance("SHA-256");
        do{
            JSONObject chunk=post("download",obj("id",file.getString("id"),"offset",offset));
            if(total<0)total=chunk.getLong("total");
            byte[] data=Base64.getDecoder().decode(chunk.getString("data"));
            if(chunk.getLong("offset")!=offset||chunk.getLong("total")!=total||data.length==0&&offset<total||offset+data.length>total)throw new IOException();
            out.write(data);digest.update(data);offset+=data.length;
            long count=offset;
            ui(()->banner.setText("Saving · "+size(count)));
        }while(offset<total);
        if(file.has("sha256")){
            StringBuilder hex=new StringBuilder();
            for(byte b:digest.digest())hex.append(String.format("%02x",b&255));
            if(!hex.toString().equals(file.getString("sha256")))throw new IOException();
        }
    }
}
