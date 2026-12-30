package hub.phone;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.*;
import java.security.KeyStore;
import javax.crypto.*;
import javax.crypto.spec.GCMParameterSpec;
import java.util.Base64;
import java.nio.charset.StandardCharsets;

final class Credentials {
    static final String ALIAS="hub-phone-v1";
    final SharedPreferences prefs;
    final KeyStore store;
    Credentials(Context ctx)throws Exception{
        prefs=ctx.getSharedPreferences("pairing",0);
        store=KeyStore.getInstance("AndroidKeyStore");
        store.load(null);
    }
    void clear()throws Exception{
        prefs.edit().clear().commit();
        store.deleteEntry(ALIAS);
    }
    void save(String value)throws Exception{
        KeyGenerator gen=KeyGenerator.getInstance("AES","AndroidKeyStore");
        gen.init(new KeyGenParameterSpec.Builder(ALIAS,KeyProperties.PURPOSE_ENCRYPT|KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build());
        Cipher c=Cipher.getInstance("AES/GCM/NoPadding");
        c.init(Cipher.ENCRYPT_MODE,gen.generateKey());
        if(!prefs.edit().putString("iv",Pinned.encode(c.getIV())).putString("data",Pinned.encode(c.doFinal(value.getBytes(StandardCharsets.UTF_8)))).commit())throw new java.io.IOException();
    }
    String read()throws Exception{
        if(!prefs.contains("data"))return null;
        Cipher c=Cipher.getInstance("AES/GCM/NoPadding");
        c.init(Cipher.DECRYPT_MODE,store.getKey(ALIAS,null),new GCMParameterSpec(128,Base64.getUrlDecoder().decode(prefs.getString("iv",""))));
        return new String(c.doFinal(Base64.getUrlDecoder().decode(prefs.getString("data",""))),StandardCharsets.UTF_8);
    }
}
