import { NextRequest,NextResponse } from 'next/server';
export async function POST(req:NextRequest){
 if(req.headers.get('origin')!==req.nextUrl.origin || req.headers.get('content-type')!=='application/json')return new Response(null,{status:403});
 const url=process.env.SUPABASE_URL,key=process.env.SUPABASE_PUBLISHABLE_KEY;
 if(!url||!key)return NextResponse.json({message:'Managed sign-in is awaiting configuration.'},{status:503});
 const input=await req.json().catch(()=>null);
 const routes:Record<string,string>={login:'token?grant_type=password',register:'signup',recover:'recover',logout:'logout',refresh:'token?grant_type=refresh_token'};
 if(!input||!Object.hasOwn(routes,input.action))return new Response(null,{status:400});
 const headers:Record<string,string>={'Content-Type':'application/json',apikey:key};
 let body={};
 if(['login','register','recover'].includes(input.action)){
    if(typeof input.email!=='string'||input.email.length>254)return new Response(null,{status:400});
    body=input.action==='recover'?{email:input.email}:{email:input.email,password:input.password};
 }else if(input.action==='refresh')body={refresh_token:req.cookies.get('nb_refresh')?.value};
 else headers.Authorization='Bearer '+(req.cookies.get('nb_access')?.value??'');
 const result=await fetch(new URL('/auth/v1/'+routes[input.action],url),{method:'POST',headers,body:JSON.stringify(body),cache:'no-store',signal:AbortSignal.timeout(10000)});
 const data=await result.json().catch(()=>({}));
 const conceal=['register','recover'].includes(input.action);
 const res=NextResponse.json({message:conceal?'Check your email for the next step.':result.ok?'Session updated.':'Session request failed.'},{status:conceal||result.ok?200:401,headers:{'Cache-Control':'no-store'}});
 const options={httpOnly:true,sameSite:'strict' as const,secure:req.nextUrl.protocol==='https:',path:'/'};
 if(result.ok&&typeof data.access_token==='string'&&typeof data.refresh_token==='string'){
    res.cookies.set('nb_access',data.access_token,{...options,maxAge:data.expires_in});
    res.cookies.set('nb_refresh',data.refresh_token,{...options,maxAge:86400*7});
 }
 if(input.action==='logout'){res.cookies.delete('nb_access');res.cookies.delete('nb_refresh');res.cookies.delete('nb_guest');}
 return res;
}
