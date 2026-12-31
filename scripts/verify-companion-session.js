const fs=require('fs'),path=require('path'),os=require('os'),{execFileSync}=require('child_process');
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'hub-session-'));
const base='companion/app/src/main/java/hub/phone/';
try{
fs.writeFileSync(path.join(tmp,'Session.java'),fs.readFileSync(base+'Session.java','utf8').replace(/^import (android|org.json).*$/gm,''));
fs.writeFileSync(path.join(tmp,'Probe.java'),`package hub.phone;
import java.util.*;
class NotificationManager{boolean enabled=true;boolean areNotificationsEnabled(){return enabled;} void cancelAll(){Monitor.count=0;}}
class Intent{Intent(Context c,Class<?> type){}}
class Context{
 NotificationManager n=new NotificationManager();int starts,stops;
 void startForegroundService(Intent i){starts++;}void stopService(Intent i){stops++;}
 NotificationManager getSystemService(Class<?> c){return n;}
}
class SharedPreferences{
 Map<String,Object> m=new HashMap<>();
 String getString(String k,String d){return (String)m.getOrDefault(k,d);}
 boolean getBoolean(String k,boolean d){return (Boolean)m.getOrDefault(k,d);}
 long getLong(String k,long d){return (Long)m.getOrDefault(k,d);}
 SharedPreferences edit(){return this;} SharedPreferences putString(String k,String v){m.put(k,v);return this;}
 SharedPreferences putLong(String k,long v){m.put(k,v);return this;}
 SharedPreferences remove(String k){m.remove(k);return this;}void apply(){} boolean commit(){return true;}
}
class Main extends Context{
 String device="phone",secret="fixture",code="";
 Main keys=this,banner=this;boolean connected;Pinned client=new Pinned();SharedPreferences prefs=new SharedPreferences();
 Context getApplicationContext(){return this;}void render(Session s){}void offline(String s){connected=false;}void setText(String s){}
}
class SystemClock{static long elapsedRealtime(){return 0;}}
class Looper{static Looper getMainLooper(){return null;}}
class Handler{
 Handler(Looper l){} long delay;Runnable next;
 java.util.concurrent.BlockingQueue<Runnable> q=new java.util.concurrent.LinkedBlockingQueue<>();
 void removeCallbacksAndMessages(Object o){next=null;q.clear();}
 void post(Runnable r){q.add(r);}void postDelayed(Runnable r,long d){next=r;delay=d;}
 void flush()throws Exception{q.poll(2,java.util.concurrent.TimeUnit.SECONDS).run();}
}
class Monitor{static int count;static void channels(Context c){}void update(String s){}static void alert(Context c,JSONObject j){count++;}}
class JSONArray{int length(){return 1;}JSONObject optJSONObject(int i){return new JSONObject("");}public String toString(){return "event"+JSONObject.id;}}
class JSONObject{
 static long id=1; JSONObject(String s){}
 JSONArray optJSONArray(String s){return new JSONArray();}
 long optLong(String s){return s.equals("eventId")?id:0;}
 String optString(String s){return s.equals("kind")?"pipeline":"completed";}
}
class Pinned{
 int calls;Exception error;static class Failure extends Exception{int code=403;}
 String post(String r,String data,String d,String s)throws Exception{assert r.equals("status");calls++;if(error!=null)throw error;return "{}";}
}
class Probe{
 public static void main(String[] args)throws Exception{
  try{
   Main a=new Main();Session s=Session.current=new Session(a);s.attach(a);s.detach(a);s.timer.flush();
   assert s.visible==null&&s.timer.delay==15000&&Monitor.count==1&&a.starts==1;
   a.client.error=new java.io.IOException();
   for(int i=0;i<6;i++){s.timer.next.run();s.timer.flush();}
   assert s.timer.delay==60000&&s.message.contains("Reconnecting");
   a.client.error=null;s.timer.next.run();s.timer.flush();
   assert s.message.equals("Online")&&Monitor.count==1;
   s.attach(a);s.timer.flush();assert a.starts==1&&s.timer.delay==4000;
   a.n.enabled=false;JSONObject.id++;s.timer.next.run();s.timer.flush();
   a.n.enabled=true;s.timer.next.run();s.timer.flush();assert Monitor.count==1;
   s.disconnect("Disconnected");int calls=a.client.calls;s.poll();assert a.client.calls==calls&&s.timer.next==null;
   s=Session.current=new Session(a);s.attach(a);s.timer.flush();assert Monitor.count==1;
   a.prefs.m.put("background",false);s.configure();s.detach(a);s.poll();assert !s.waiting&&s.timer.next==null;
   a.client.error=new Pinned.Failure();s.attach(a);s.timer.flush();
   assert Session.current==null&&!a.prefs.m.containsKey("history")&&Monitor.count==0;
   assert Session.certificateFailure(new javax.net.ssl.SSLPeerUnverifiedException("test"));
   System.out.println("Session lifecycle, background retry/recovery, restart, preference, denial, stop, TLS and revocation passed with Android doubles");
  }finally{if(Session.current!=null)Session.current.disconnect("done");}
 }
}
`);
execFileSync('javac',['-d',tmp,base+'Delivery.java',path.join(tmp,'Session.java'),path.join(tmp,'Probe.java')]);
execFileSync('java',['-ea','-cp',tmp,'hub.phone.Probe'],{stdio:'inherit',timeout:10000});
}finally{fs.rmSync(tmp,{recursive:true,force:true});}
