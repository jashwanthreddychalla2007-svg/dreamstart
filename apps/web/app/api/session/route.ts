import { NextRequest,NextResponse } from 'next/server';

function jsonError(message:string,status:number){
 return NextResponse.json({message},{status,headers:{'Cache-Control':'no-store'}});
}

function allowedOrigins(req:NextRequest){
 const origins=new Set([req.nextUrl.origin]);
 const forwardedHost=req.headers.get('x-forwarded-host')?.split(',')[0]?.trim();
 const host=forwardedHost||req.headers.get('host');
 const proto=req.headers.get('x-forwarded-proto')?.split(',')[0]?.trim()||req.nextUrl.protocol.replace(':','');
 if(host&&['http','https'].includes(proto)){
  try{origins.add(new URL(`${proto}://${host}`).origin);}catch{}
 }
 return origins;
}

export async function POST(req:NextRequest){
 try{
  const origin=req.headers.get('origin');
  if(!origin||!allowedOrigins(req).has(new URL(origin).origin))return jsonError('This account request came from an untrusted origin. Reload the page and try again.',403);
  const contentType=req.headers.get('content-type')?.split(';',1)[0]?.trim().toLowerCase();
  if(contentType!=='application/json')return jsonError('Expected a JSON account request.',415);
  const url=process.env.SUPABASE_URL,key=process.env.SUPABASE_PUBLISHABLE_KEY;
  if(!url||!key)return jsonError('Managed sign-in is awaiting configuration.',503);
  const input=await req.json().catch(()=>null);
  if(!input||typeof input!=='object'||Array.isArray(input))return jsonError('Invalid account request.',400);
  const routes:Record<string,string>={login:'token?grant_type=password',register:'signup',recover:'recover',logout:'logout',refresh:'token?grant_type=refresh_token',password:'user'};
  if(typeof input.action!=='string'||(!Object.hasOwn(routes,input.action)&&input.action!=='recovery-session'))return jsonError('Unsupported account action.',400);
  const headers:Record<string,string>={'Content-Type':'application/json',apikey:key};
  let body:Record<string,unknown>={};
  if(['login','register','recover'].includes(input.action)){
   if(typeof input.email!=='string'||input.email.length>254)return jsonError('Enter a valid email address.',400);
   if(input.action!=='recover'&&(typeof input.password!=='string'||input.password.length<8||input.password.length>128))return jsonError('Password must be between 8 and 128 characters.',400);
   if(input.action==='recover')routes.recover='recover?redirect_to='+encodeURIComponent(new URL('/reset-password',req.nextUrl.origin).toString());
   body=input.action==='recover'?{email:input.email}:{email:input.email,password:input.password};
  }else if(input.action==='refresh'){
   body={refresh_token:req.cookies.get('nb_refresh')?.value};
  }else if(input.action==='recovery-session'){
   if(typeof input.accessToken!=='string'||input.accessToken.length<20||input.accessToken.length>8192)return jsonError('Recovery link is invalid or expired.',400);
   headers.Authorization='Bearer '+input.accessToken;
  }else{
   headers.Authorization='Bearer '+(req.cookies.get('nb_access')?.value??'');
   if(input.action==='password'&&(typeof input.password!=='string'||input.password.length<10||input.password.length>128))return jsonError('Password must be between 10 and 128 characters.',400);
   if(input.action==='password')body={password:input.password};
  }
  const result=await fetch(new URL(input.action==='recovery-session'?'/auth/v1/user':'/auth/v1/'+routes[input.action],url),{
   method:input.action==='password'?'PUT':input.action==='recovery-session'?'GET':'POST',headers,
   body:['password','recovery-session'].includes(input.action)?undefined:JSON.stringify(body),
   cache:'no-store',signal:AbortSignal.timeout(10000)
  });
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
 }catch(error){
  console.error('Account session request failed:',error instanceof Error?error.message:'unknown error');
  return jsonError('Sign-in service is temporarily unavailable. Please try again.',502);
 }
}
