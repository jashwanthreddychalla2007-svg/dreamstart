import {NextRequest, NextResponse} from 'next/server';
export const dynamic='force-dynamic';
type Params={params:Promise<{route:string[]}>};
async function proxy(req:NextRequest,ctx:Params){
 const {route}=await ctx.params;
 if(route.some(s=>!/^[a-zA-Z0-9-]+$/.test(s)))return new Response(null,{status:404});
 if(!['GET','HEAD'].includes(req.method)&&req.headers.get('origin')&&req.headers.get('origin')!==req.nextUrl.origin)return new Response(null,{status:403});
 const apiOrigin=process.env.API_ORIGIN||(process.env.API_HOSTPORT?`http://${process.env.API_HOSTPORT}`:'http://127.0.0.1:4100');
 const url=new URL('/api/v1/'+route.join('/'),apiOrigin);
 url.search=req.nextUrl.search;
 const headers=new Headers();
 const guest=req.cookies.get('nb_guest')?.value,access=req.cookies.get('nb_access')?.value,refresh=req.cookies.get('nb_refresh')?.value;
 if(guest && /^[a-f0-9]{64}$/.test(guest)) headers.set('Cookie','nb_guest='+guest);
 if(access)headers.set('Authorization','Bearer '+access);
 for(const name of ['x-razorpay-signature','x-razorpay-event-id']){const value=req.headers.get(name);if(value)headers.set(name,value);}
 const write=!['GET','HEAD'].includes(req.method);
 if(write&&req.headers.get('content-type')?.split(';')[0]!=='application/json')return new Response(null,{status:415});
 if(write)headers.set('Content-Type','application/json');
 try{
   const body=write?await req.text():undefined;
   if(body&&body.length>32_000)return new Response(null,{status:413});
   let upstream=await fetch(url,{method:req.method,headers,body,cache:'no-store',redirect:'error',signal:AbortSignal.timeout(70_000)});
   let rotated:{access_token:string,refresh_token:string,expires_in:number}|null=null;
   const authUrl=process.env.SUPABASE_URL,key=process.env.SUPABASE_PUBLISHABLE_KEY;
   if(upstream.status===401&&refresh&&authUrl&&key){
    try{
     const response=await fetch(new URL('/auth/v1/token?grant_type=refresh_token',authUrl),{method:'POST',headers:{'Content-Type':'application/json',apikey:key},body:JSON.stringify({refresh_token:refresh}),cache:'no-store',signal:AbortSignal.timeout(10000)});
     const data=await response.json().catch(()=>({}));
     if(response.ok&&typeof data.access_token==='string'&&typeof data.refresh_token==='string'){
      rotated={access_token:data.access_token,refresh_token:data.refresh_token,expires_in:Number(data.expires_in)||3600};headers.set('Authorization','Bearer '+data.access_token);
      upstream=await fetch(url,{method:req.method,headers,body,cache:'no-store',redirect:'error',signal:AbortSignal.timeout(70_000)});
     }
    }catch{}
   }
   const result=new NextResponse(upstream.body,{status:upstream.status,headers:{'content-type':'application/json','cache-control':'no-store'}});
   for(const value of upstream.headers.getSetCookie())result.headers.append('set-cookie',value);
   if(rotated){const options={httpOnly:true,sameSite:'strict' as const,secure:req.nextUrl.protocol==='https:',path:'/'};result.cookies.set('nb_access',rotated.access_token,{...options,maxAge:rotated.expires_in});result.cookies.set('nb_refresh',rotated.refresh_token,{...options,maxAge:86400*7});}
   return result;
 }catch(error){
   console.warn('API proxy request failed',error);
   return NextResponse.json({message:'The service is starting or temporarily unavailable. Please try again shortly.'},{status:503});
 }
}
export {proxy as GET,proxy as POST,proxy as PUT};
