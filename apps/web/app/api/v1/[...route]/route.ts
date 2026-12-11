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
 const guest=req.cookies.get('nb_guest')?.value,access=req.cookies.get('nb_access')?.value;
 if(guest && /^[a-f0-9]{64}$/.test(guest)) headers.set('Cookie','nb_guest='+guest);
 if(access)headers.set('Authorization','Bearer '+access);
 for(const name of ['x-razorpay-signature','x-razorpay-event-id']){const value=req.headers.get(name);if(value)headers.set(name,value);}
 const write=!['GET','HEAD'].includes(req.method);
 if(write&&req.headers.get('content-type')?.split(';')[0]!=='application/json')return new Response(null,{status:415});
 if(write)headers.set('Content-Type','application/json');
 try{
   const body=write?await req.text():undefined;
   if(body&&body.length>32_000)return new Response(null,{status:413});
   const upstream=await fetch(url,{method:req.method,headers,body,cache:'no-store',redirect:'error',signal:AbortSignal.timeout(70_000)});
   const result=new NextResponse(upstream.body,{status:upstream.status,headers:{'content-type':'application/json','cache-control':'no-store'}});
   for(const value of upstream.headers.getSetCookie())result.headers.append('set-cookie',value);
   return result;
 }catch(error){
   console.warn('API proxy request failed',error);
   return NextResponse.json({message:'The service is starting or temporarily unavailable. Please try again shortly.'},{status:503});
 }
}
export {proxy as GET,proxy as POST,proxy as PUT};
