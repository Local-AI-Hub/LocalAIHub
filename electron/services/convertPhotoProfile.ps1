$ErrorActionPreference='Stop'
Add-Type -ReferencedAssemblies System.Drawing -TypeDefinition @'
using System;
using System.Drawing;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
using System.ComponentModel;
public static class HubPhotoColor {
    [StructLayout(LayoutKind.Sequential,CharSet=CharSet.Unicode)]
    private struct Profile { public uint type; public string file; public uint size; }
    [DllImport("mscms",CharSet=CharSet.Unicode,SetLastError=true)]
    private static extern IntPtr OpenColorProfileW(ref Profile p,uint access,uint share,uint mode);
    [DllImport("mscms")] private static extern bool CloseColorProfile(IntPtr p);
    [DllImport("mscms",SetLastError=true)] private static extern IntPtr CreateMultiProfileTransform(IntPtr[] profiles,uint count,uint[] intents,uint n,uint flags,uint preferred);
    [DllImport("mscms")] private static extern bool DeleteColorTransform(IntPtr t);
    [DllImport("mscms",SetLastError=true)] private static extern bool TranslateBitmapBits(IntPtr t,byte[] src,uint format,int w,int h,int stride,[Out] byte[] dest,uint destFormat,int destStride,IntPtr cb,IntPtr param);
    private static IntPtr Open(string file){
        Profile p=new Profile{type=1,file=file,size=(uint)(file.Length+1)*2};
        IntPtr h=OpenColorProfileW(ref p,1,1,3);
        if(h==IntPtr.Zero)throw new Win32Exception();return h;
    }
    public static void Convert(string input,string source,string destination,string output){
        IntPtr a=IntPtr.Zero,b=IntPtr.Zero,t=IntPtr.Zero;
        try{
            a=Open(source);b=Open(destination);
            t=CreateMultiProfileTransform(new[]{a,b},2,new uint[]{1,1},2,3,0);
            if(t==IntPtr.Zero)throw new Win32Exception();
            using(Bitmap bitmap=new Bitmap(input)){
                int w=bitmap.Width,h=bitmap.Height,stride=(w*3+3)&~3;
                var data=bitmap.LockBits(new Rectangle(0,0,w,h),ImageLockMode.ReadWrite,PixelFormat.Format32bppArgb);
                try{
                    byte[] row=new byte[w*4],src=new byte[stride*32],dst=new byte[src.Length];
                    for(int y=0;y<h;y+=32){
                        int lines=Math.Min(32,h-y);
                        for(int j=0;j<lines;j++){
                            Marshal.Copy(IntPtr.Add(data.Scan0,(y+j)*data.Stride),row,0,row.Length);
                            for(int x=0;x<w;x++)Buffer.BlockCopy(row,x*4,src,j*stride+x*3,3);
                        }
                        if(!TranslateBitmapBits(t,src,4,w,lines,stride,dst,4,stride,IntPtr.Zero,IntPtr.Zero))throw new Win32Exception();
                        for(int j=0;j<lines;j++){
                            var ptr=IntPtr.Add(data.Scan0,(y+j)*data.Stride);
                            Marshal.Copy(ptr,row,0,row.Length);
                            for(int x=0;x<w;x++)Buffer.BlockCopy(dst,j*stride+x*3,row,x*4,3);
                            Marshal.Copy(row,0,ptr,row.Length);
                        }
                    }
                }finally{bitmap.UnlockBits(data);}
                bitmap.Save(output,ImageFormat.Png);
            }
        }finally{if(t!=IntPtr.Zero)DeleteColorTransform(t);if(b!=IntPtr.Zero)CloseColorProfile(b);if(a!=IntPtr.Zero)CloseColorProfile(a);}
    }
}
'@
[HubPhotoColor]::Convert($env:HUB_ICC_INPUT,$env:HUB_ICC_PROFILE,$env:HUB_ICC_SRGB,$env:HUB_ICC_OUTPUT)
