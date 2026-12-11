import { NextRequest,NextResponse } from 'next/server';
export async function POST(req:NextRequest){
 if(req.headers.get('origin')!==req.nextUrl.origin || req.headers.get('content-type')!=='application/json')return new Response(null,{status:403});
 const url=process.env.SUPABASE_URL,key=process.env.SUPABASE_PUBLISHABLE_KEY;
 if(!url||!key)return NextResponse.json({message:'Managed sign-in is awaiting configuration.'},{status:503});
 const input=await req.json().catch(()=>null);
 const routes:Record<string,string>={login:'token?grant_type=password',register:'signup',recover:'recover',logout:'logout',refresh:'token?grant_type=refresh_token',password:'user'};
 if(!input||(!Object.hasOwn(routes,input.action)&&!['recovery-session'].includes(input.action)))return new Response(null,{status:400});
 const headers:Record<string,string>={'Content-Type':'application/json',apikey:key};
 let body={};
 if(['login','register','recover'].includes(input.action)){
    if(typeof input.email!=='string'||input.email.length>254)return new Response(null,{status:400});
    if(input.action==='recover')routes.recover='recover?redirect_to='+encodeURIComponent(new URL('/reset-password',req.nextUrl.origin).toString());
    body=input.action==='recover'?{email:input.email}:{email:input.email,password:input.password};
 }else if(input.action==='refresh')body={refresh_token:req.cookies.get('nb_refresh')?.value};
 else if(input.action==='recovery-session'){
    if(typeof input.accessToken!=='string'||input.accessToken.length<20||input.accessToken.length>8192)return new Response(null,{status:400});
    headers.Authorization='Bearer '+input.accessToken;
 }else{
    headers.Authorization='Bearer '+(req.cookies.get('nb_access')?.value??'');
    if(input.action==='password'&&(typeof input.password!=='string'||input.password.length<10||input.password.length>128))return new Response(null,{status:400});
    if(input.action==='password')body={password:input.password};
 }
 const result=await fetch(new URL(input.action==='recovery-session'?'/auth/v1/user':'/auth/v1/'+routes[input.action],url),{method:input.action==='password'?'PUT':input.action==='recovery-session'?'GET':'POST',headers,body:['password','recovery-session'].includes(input.action)?undefined:JSON.stringify(body),cache:'no-store',signal:AbortSignal.timeout(10000)});
 const data=await result.json().catch(()=>({}));
 const conceal=['register','recover'].includes(input.action);
 const res=NextResponse.json({message:conceal?'Check your email for the next step.':result.ok?'Session updated.':'Session request failed.'},{status:conceal||result.ok?200:401,headers:{'Cache-Control':'no-store'}});
 const options={httpOnly:true,sameSite:'strict' as const,secure:req.nextUrl.protocol==='https:',path:'/'};
 if(result.ok&&typeof data.access_token==='string'&&typeof data.refresh_token==='string'){
    res.cookies.set('nb_access',data.access_token,{...options,maxAge:data.expires_in});
    res.cookies.set('nb_refresh',data.refresh_token,{...options,maxAge:86400*7});
 }
 if(result.ok&&input.action==='recovery-session')res.cookies.set('nb_access',input.accessToken,{httpOnly:true,sameSite:'strict',secure:req.nextUrl.protocol==='https:',path:'/',maxAge:3600});
 if(input.action==='logout'){res.cookies.delete('nb_access');res.cookies.delete('nb_refresh');res.cookies.delete('nb_guest');}
 return res;
}
