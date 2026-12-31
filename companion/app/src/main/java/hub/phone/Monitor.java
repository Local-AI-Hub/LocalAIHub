package hub.phone;

import android.app.*;
import android.content.*;
import android.os.*;
import org.json.*;

public final class Monitor extends Service {
    static final int FLAGS=PendingIntent.FLAG_IMMUTABLE|PendingIntent.FLAG_UPDATE_CURRENT;
    static final String CONNECTION="connection";
    static final String[] KINDS={"pipeline","tool","model"};
    static PendingIntent open(Context c,long event){
        Intent i=new Intent(c,Main.class).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP|Intent.FLAG_ACTIVITY_CLEAR_TOP);
        if(event>0)i.setAction("job."+event).putExtra("event",event);
        return PendingIntent.getActivity(c,0,i,FLAGS);
    }
    static Notification.Builder notice(Context c,String channel,String title){
        return new Notification.Builder(c,channel).setSmallIcon(R.drawable.hub)
            .setContentTitle(title).setVisibility(Notification.VISIBILITY_SECRET).setOnlyAlertOnce(true);
    }
    static void channels(Context c){
        NotificationManager n=c.getSystemService(NotificationManager.class);
        n.createNotificationChannel(new NotificationChannel(CONNECTION,"PC connection",NotificationManager.IMPORTANCE_LOW));
        for(String k:KINDS)n.createNotificationChannel(new NotificationChannel(k,Delivery.title(k),NotificationManager.IMPORTANCE_DEFAULT));
    }
    static void alert(Context c,JSONObject item){
        String kind=item.optString("kind");
        long event=item.optLong("eventId");
        PendingIntent tap=open(c,event);
        String title=Delivery.title(kind)+(item.optString("status").equals("completed")?" completed":" failed");
        try{
            c.getSystemService(NotificationManager.class).notify("job."+event,2,notice(c,kind,title)
                .setContentText("Tap for job details").setContentIntent(tap).setAutoCancel(true)
                .addAction(new Notification.Action.Builder(null,"View job",tap).build()).build());
        }catch(SecurityException denied){ /* History remains accessible. */ }
    }
    String last;
    void update(String status){
        if(status.equals(last))return;
        Intent intent=new Intent(this,Monitor.class).setAction("stop");
        PendingIntent stop=PendingIntent.getService(this,1,intent,FLAGS);
        Notification n=notice(this,CONNECTION,"Hub Companion").setContentText(status)
            .setOngoing(true).setShowWhen(false).setContentIntent(open(this,0))
            .addAction(new Notification.Action.Builder(null,"Disconnect",stop).build()).build();
        startForeground(1,n);
        last=status;
    }
    @Override public int onStartCommand(Intent intent,int flags,int id){
        Session s=Session.current;
        if(intent!=null&&"stop".equals(intent.getAction())){
            if(s!=null)s.disconnect("Disconnected");
            stopSelf();
        }else if(s==null||!s.background()){
            stopSelf();
        }else{
            try{update(s.message);s.service=this;s.starting=false;}
            catch(RuntimeException unavailable){s.fallback();stopSelf();}
        }
        return START_NOT_STICKY;
    }
    @Override public void onTaskRemoved(Intent root){
        if(Session.current!=null)Session.current.disconnect("Disconnected");
        stopSelf();
    }
    @Override public void onDestroy(){
        Session s=Session.current;
        if(s!=null&&s.service==this)s.service=null;
        stopForeground(STOP_FOREGROUND_REMOVE);
        super.onDestroy();
    }
    @Override public IBinder onBind(Intent intent){return null;}
}
