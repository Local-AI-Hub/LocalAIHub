package hub.phone;

// The acknowledgement is cumulative. Canceled and uncertain jobs advance it silently.
final class Delivery {
    static boolean alert(long cursor,long event,String kind,String status,boolean enabled){
        return event>cursor && enabled && (kind.equals("pipeline")||kind.equals("model")||kind.equals("tool"))
            && (status.equals("completed")||status.equals("failed"));
    }
    static int retry(int delay){return Math.min(60000,Math.max(4000,delay*2));}
    static String title(String kind){
        return switch(kind){
            case "pipeline" -> "Pipeline run";
            case "tool" -> "Tool installation";
            case "model" -> "Model download";
            default -> "Job";
        };
    }
}
