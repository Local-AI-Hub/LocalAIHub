package hub.phone;

import java.io.*;
import java.net.*;
import java.security.*;
import java.security.cert.*;
import java.nio.charset.StandardCharsets;
import java.util.Base64;
import javax.net.ssl.*;

final class Pinned {
    final String endpoint, challenge, pin;
    final SSLSocketFactory factory;
    static String encode(byte[] bytes) {return Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);}
    static String proof(String s) throws Exception {
        return encode(MessageDigest.getInstance("SHA-256").digest(s.getBytes(StandardCharsets.UTF_8)));
    }
    static String random() {
        byte[] bytes=new byte[32];
        new SecureRandom().nextBytes(bytes);
        return encode(bytes);
    }
    Pinned(String invite) throws Exception {
        String[] p=invite.trim().split("\\|",-1);
        if(p.length!=4||!"1".equals(p[0])||!p[1].matches("https://(10\\.|192\\.168\\.|172\\.(1[6-9]|2[0-9]|3[01])\\.)[0-9.]+:[0-9]{4,5}")||
            !p[2].matches("[\\w-]{43}")||!p[3].matches("[\\w-]{43}"))throw new IOException();
        endpoint=p[1];pin=p[2];challenge=p[3];
        URL url=new URL(endpoint);
        if(url.getPort()<1024||url.getPort()>65535||!InetAddress.getByName(url.getHost()).getHostAddress().equals(url.getHost()))throw new IOException();
        SSLContext context=SSLContext.getInstance("TLS");
        context.init(null,new TrustManager[]{new X509TrustManager(){
            public X509Certificate[] getAcceptedIssuers(){return new X509Certificate[0];}
            public void checkClientTrusted(X509Certificate[] chain,String auth)throws CertificateException{throw new CertificateException();}
            public void checkServerTrusted(X509Certificate[] chain,String auth)throws CertificateException{
                if(chain==null||chain.length!=1)throw new CertificateException();
                chain[0].checkValidity();
                try{
                    byte[] digest=MessageDigest.getInstance("SHA-256").digest(chain[0].getEncoded());
                    if(!MessageDigest.isEqual(Base64.getUrlDecoder().decode(pin),digest))throw new CertificateException();
                }catch(GeneralSecurityException ex){throw new CertificateException(ex);}
            }
        }},null);
        factory=context.getSocketFactory();
    }
    static class Failure extends IOException {
        final int code;
        Failure(int status){code=status;}
    }
    String post(String route,String body,String device,String secret)throws Exception{
        HttpsURLConnection c=(HttpsURLConnection)new URL(endpoint+"/v1/"+route).openConnection(Proxy.NO_PROXY);
        try{
            c.setSSLSocketFactory(factory);
            c.setInstanceFollowRedirects(false);
            c.setConnectTimeout(6000);c.setReadTimeout((route.equals("finish")||route.equals("inputFinish"))?180000:30000);
            c.setRequestMethod("POST");c.setDoOutput(true);
            c.setRequestProperty("Content-Type","application/json");
            if(!route.equals("pair")){
                c.setRequestProperty("Authorization","Bearer "+secret);
                c.setRequestProperty("X-Device",device);
            }
            byte[] bytes=body.getBytes(StandardCharsets.UTF_8);
            c.setFixedLengthStreamingMode(bytes.length);
            try(OutputStream out=c.getOutputStream()){out.write(bytes);}
            int code=c.getResponseCode();
            if(code!=200&&code!=202)throw new Failure(code);
            try(InputStream in=c.getInputStream();ByteArrayOutputStream result=new ByteArrayOutputStream()){
                byte[] buf=new byte[16384];
                for(int n;(n=in.read(buf))!=-1;){
                    if(result.size()+n>1600000)throw new IOException();
                    result.write(buf,0,n);
                }
                return result.toString("UTF-8");
            }
        }finally{c.disconnect();}
    }
}
