package hub.phone;

import android.app.NotificationManager;
import android.content.*;
import android.os.*;
import org.json.*;
import java.util.concurrent.*;

// Main-thread session shared across activity instances. Only status reads are retried.
final class Session {
    static volatile Session current;
    static String lastReason="Disconnected";
    final Context app;
    final SharedPreferences prefs;
    final Handler timer=new Handler(Looper.getMainLooper());
    final ExecutorService worker=Executors.newSingleThreadExecutor();
    final Pinned client;
    final String device,secret;
    Main visible;
    Monitor service;
    JSONObject snapshot;
    String message="Connecting",code;
    long deadline;
    int delay=2000;
    boolean waiting,limited,starting;

    Session(Main a){
        app=a.getApplicationContext();prefs=a.keys.prefs;client=a.client;device=a.device;secret=a.secret;
        code=a.code;deadline=SystemClock.elapsedRealtime()+90000;
        Monitor.channels(app);
    }
    boolean background(){return !limited&&prefs.getBoolean("background",true);}
    void attach(Main a){
        visible=a;
        a.connected=true;
        a.render(this);
        configure();
        poll();
    }
    void detach(Main a){
        if(visible==a)visible=null;
        if(!background())timer.removeCallbacksAndMessages(null);
    }
    void configure(){
        if(!background()){
            starting=false;app.stopService(new Intent(app,Monitor.class));
        }else if(visible!=null&&service==null&&!starting){
            starting=true;
            try{app.startForegroundService(new Intent(app,Monitor.class));}
            catch(RuntimeException restricted){fallback();}
        }
    }
    void fallback(){
        limited=true;starting=false;
        if(visible!=null)visible.banner.setText("Background access unavailable. Keep this app open.");
    }
    void disconnect(String reason){
        if(current!=this)return;
        lastReason=reason;current=null;
        timer.removeCallbacksAndMessages(null);worker.shutdownNow();
        app.stopService(new Intent(app,Monitor.class));
        if(visible!=null)visible.offline(reason);
        visible=null;
    }
    void poll(){
        if(current!=this||waiting||(visible==null&&!background()))return;
        timer.removeCallbacksAndMessages(null);
        waiting=true;
        worker.execute(()->{
            try{
                JSONObject result=new JSONObject(client.post("status","{}",device,secret));
                timer.post(()->response(result,null));
            }catch(Exception failure){timer.post(()->response(null,failure));}
        });
    }
    static boolean certificateFailure(Throwable failure){
        for(Throwable cause=failure;cause!=null;cause=cause.getCause()){
            if(cause instanceof java.security.cert.CertificateException||cause instanceof javax.net.ssl.SSLPeerUnverifiedException)return true;
        }
        return false;
    }
    void response(JSONObject result,Exception failure){
        if(current!=this)return;
        waiting=false;
        if(result!=null){
            snapshot=result;code="";message="Online";delay=2000;
            accept(result);
        }else if(failure instanceof Pinned.Failure f&&f.code==403){
            if(code.isEmpty()||SystemClock.elapsedRealtime()>deadline){
                app.getSystemService(NotificationManager.class).cancelAll();
                prefs.edit().remove("history").apply();
                disconnect("Access denied or revoked. Check desktop pairing.");return;
            }
            message="Waiting for desktop approval";
        }else if(certificateFailure(failure)){
            disconnect("Cannot verify PC certificate. Check the clock and pairing.");return;
        }else{
            delay=Delivery.retry(delay);message="Reconnecting to PC";
        }
        if(service!=null)try{service.update(message);}catch(RuntimeException denied){fallback();configure();}
        if(visible!=null)visible.render(this);
        if(current==this&&(visible!=null||background()))
            timer.postDelayed(this::poll,failure!=null?delay:visible==null?15000:4000);
    }
    void accept(JSONObject result){
        JSONArray jobs=result.optJSONArray("jobs");
        if(jobs==null)return;
        long cursor=Math.max(result.optLong("ack"),prefs.getLong("cursor",0)),next=cursor;
        for(int i=0;i<jobs.length();i++)next=Math.max(next,jobs.optJSONObject(i).optLong("eventId"));
        String history=jobs.toString();
        if(next==cursor&&history.equals(prefs.getString("history","")))return;
        // Persist before posting, including when notifications are disabled or denied.
        if(!prefs.edit().putString("history",history).putLong("cursor",next).commit())return;
        boolean allowed=app.getSystemService(NotificationManager.class).areNotificationsEnabled();
        for(int i=jobs.length()-1;i>=0;i--){
            JSONObject item=jobs.optJSONObject(i);
            String kind=item.optString("kind");
            if(Delivery.alert(cursor,item.optLong("eventId"),kind,item.optString("status"),allowed&&prefs.getBoolean(kind,true)))
                Monitor.alert(app,item);
        }
    }
}
