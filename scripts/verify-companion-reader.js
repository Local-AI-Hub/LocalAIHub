// Run the Android text decoder and scene reader with Java bitmap doubles.
const fs=require('fs'),os=require('os'),path=require('path'),cp=require('child_process');
const base='companion/app/src/main/java/hub/phone/';
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'hub-reader-'));
try{
  const code=fs.readFileSync(base+'MeshView.java','utf8');
  const scene=code.slice(code.indexOf('    static class Part'),code.indexOf('    final Scene scene;'));
  const file=path.join(dir,'ReaderTest.java');
  fs.writeFileSync(file,`package hub.phone;
import java.io.*;
import java.nio.*;
import java.nio.charset.StandardCharsets;
class ReaderTest {
    ${scene}
    static class Bitmap {enum Config{ARGB_8888}}
    static class BitmapFactory{
        static int width=512;
        static class Options{
            boolean inJustDecodeBounds;
            int outWidth,outHeight,inSampleSize;
            String outMimeType="image/png";
            Bitmap.Config inPreferredConfig;
        }
        static Bitmap decodeByteArray(byte[] b,int i,int n,Options o){
            o.outWidth=width;o.outHeight=512;return new Bitmap();
        }
    }
    public static void main(String[] args)throws Exception{
        String text="line 1\\n\\ud83d\\udcf1<script>alert(1)</script>".repeat(500);
        assert PlainText.decode(text.getBytes(StandardCharsets.UTF_8)).equals(text);
        assert PlainText.supports("output.JSON")&&!PlainText.supports("test.html")&&!PlainText.supports("test.js");
        for(byte b:new byte[]{0,-1})try{PlainText.decode(new byte[]{b});throw new Error();}catch(IOException expected){}
        ByteBuffer data=ByteBuffer.allocate(128).order(ByteOrder.LITTLE_ENDIAN);
        data.putInt(1).putInt(3).putInt(4);
        Scene model=new Scene(data.array());
        assert model.triangles==1&&model.textures==1&&model.parts[0].vertices.capacity()==96;
        BitmapFactory.width=32768;
        try{new Scene(data.array());throw new Error();}catch(IOException expected){}
        data.putInt(4,300003);
        try{new Scene(data.array());throw new Error();}catch(IOException expected){}
        System.out.println("Literal UTF-8 reader, invalid input, packed mesh and texture limits passed");
    }
}`);
  cp.execFileSync('javac',['-encoding','UTF-8','-d',dir,base+'PlainText.java',file]);
  cp.execFileSync('java',['-ea','-cp',dir,'hub.phone.ReaderTest'],{stdio:'inherit'});
}finally{fs.rmSync(dir,{recursive:true,force:true});}
