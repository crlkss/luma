package local.multiverso.luma.android;

import java.net.InetAddress;

final class PublicNetworkAddress {
    private PublicNetworkAddress(){}
    static boolean allowedHost(String hostname){
        if(!hostname.matches("[0-9.]+")&&!hostname.contains(":"))return true;
        try{return allowed(InetAddress.getByName(hostname));}catch(java.net.UnknownHostException error){return false;}
    }
    static boolean allowed(InetAddress address){
        if(address.isAnyLocalAddress()||address.isLoopbackAddress()||address.isLinkLocalAddress()||address.isSiteLocalAddress()||address.isMulticastAddress())return false;
        byte[] bytes=address.getAddress();
        if(bytes.length==4){int a=bytes[0]&255,b=bytes[1]&255,c=bytes[2]&255;
            return a>0&&a<224&&a!=10&&a!=127&&!(a==100&&b>=64&&b<=127)&&!(a==169&&b==254)&&!(a==172&&b>=16&&b<=31)&&!(a==192&&(b==0||b==168||b==88&&c==99))&&!(a==198&&(b==18||b==19||b==51&&c==100))&&!(a==203&&b==0&&c==113);
        }
        if(bytes.length!=16||(bytes[0]&224)!=32)return false;
        int a=bytes[0]&255,b=bytes[1]&255,c=bytes[2]&255,d=bytes[3]&255;
        return !(a==32&&b==2)&&!(a==32&&b==1&&(c<2||c==13&&d==184));
    }
}
