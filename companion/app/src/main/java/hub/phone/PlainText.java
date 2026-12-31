package hub.phone;

import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.io.IOException;

final class PlainText {
    static boolean supports(String name){
        return name.matches("(?i).*\\.(txt|md|markdown|json|jsonl|srt|vtt|csv|tsv)$");
    }
    static String decode(byte[] bytes)throws IOException{
        String text=StandardCharsets.UTF_8.newDecoder().decode(ByteBuffer.wrap(bytes)).toString();
        if(text.indexOf('\0')>=0)throw new IOException();
        return text.startsWith("\ufeff")?text.substring(1):text;
    }
}
