// Exercise the native player's Java byte source without Android or actual media.
const fs=require('fs'),path=require('path'),os=require('os'),cp=require('child_process');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'phone-seek-'));
try{
  const code=fs.readFileSync('companion/app/src/main/java/hub/phone/Viewer.java','utf8');
  const source=code.slice(code.indexOf('    final class Source'),code.indexOf('    void open('));
  const test=`import java.io.*;
import java.util.*;
class SeekTest {
    SeekTest a=this;
    boolean active=true,changed;
    boolean valid(){return active;}
    byte[] original=new byte[2750000];
    int requests;
    JSONObject obj(Object...v){
        JSONObject o=new JSONObject();
        for(int i=0;i<v.length;i+=2)o.put((String)v[i],v[i+1]);
        return o;
    }
    JSONObject post(String route,JSONObject q){
        requests++;assert route.equals("download");
        int offset=(int)q.getLong("offset");
        byte[] bytes=Arrays.copyOfRange(original,offset,Math.min(offset+1048576,original.length));
        return obj("total",(long)original.length+(changed?1:0),"offset",(long)offset,"data",Base64.getEncoder().encodeToString(bytes));
    }
${source}
    public static void main(String[] args)throws Exception{new SeekTest().run();}
    void run()throws Exception{
        new Random(37).nextBytes(original);
        Source s=new Source(obj("id","part","bytes",(long)original.length));
        byte[] data=new byte[65536];
        for(int offset:new int[]{0,16,1048575,1048576,2450000,2749990,378}){
            int n=s.readAt(offset,data,4,64000);
            assert n>0&&Arrays.equals(data,4,4+n,original,offset,offset+n);
        }
        assert requests==4;
        assert s.readAt(original.length,data,0,1)==-1;
        changed=true;
        try{s.readAt(1800000,data,0,100);throw new Error();}catch(IOException expected){}
        active=false;
        try{s.readAt(400,data,0,100);throw new Error();}catch(IOException expected){}
        s.close();
        System.out.println("Android byte source with fake transport passed seeks, cache, EOF, length mismatch and disconnect");
    }
}
class JSONObject extends HashMap<String,Object>{
    String getString(String k){return (String)get(k);}
    long getLong(String k){return (Long)get(k);}
}
abstract class MediaDataSource{}
`;
  fs.writeFileSync(path.join(dir,'SeekTest.java'),test);
  cp.execFileSync('java',['-ea',path.join(dir,'SeekTest.java')],{stdio:'inherit'});
}finally{fs.rmSync(dir,{recursive:true,force:true});}
