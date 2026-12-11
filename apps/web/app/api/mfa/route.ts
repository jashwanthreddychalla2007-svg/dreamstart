import {NextRequest,NextResponse} from 'next/server';

const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export async function POST(req:NextRequest){
 if(req.headers.get('origin')!==req.nextUrl.origin||req.headers.get('content-type')!=='application/json')return new Response(null,{status:403});
 const url=process.env.SUPABASE_URL,key=process.env.SUPABASE_PUBLISHABLE_KEY,token=req.cookies.get('nb_access')?.value;
 if(!url||!key)return NextResponse.json({message:'Managed sign-in is awaiting configuration.'},{status:503});
 if(!token)return NextResponse.json({message:'Sign in before managing multi-factor authentication.'},{status:401});
 const input=await req.json().catch(()=>null);
 if(!input||!['list','enroll','challenge','verify','remove'].includes(input.action))return new Response(null,{status:400});
 if(['challenge','verify','remove'].includes(input.action)&&!(typeof input.factorId==='string'&&uuid.test(input.factorId)))return new Response(null,{status:400});
 if(input.action==='verify'&&(!(typeof input.challengeId==='string'&&uuid.test(input.challengeId))||!(typeof input.code==='string'&&/^\d{6,8}$/.test(input.code))))return new Response(null,{status:400});
 const factor=input.action==='list'?'':input.action==='enroll'?'/factors':'/factors/'+input.factorId;
 const endpoint=input.action==='list'?'/auth/v1/factors':input.action==='enroll'?'/auth/v1/factors':input.action==='challenge'?'/auth/v1/factors/'+input.factorId+'/challenge':input.action==='verify'?'/auth/v1/factors/'+input.factorId+'/verify':'/auth/v1/factors/'+input.factorId;
 const method=input.action==='list'?'GET':input.action==='remove'?'DELETE':'POST';
 const body=input.action==='enroll'?{factor_type:'totp',friendly_name:'NIGHTBITE staff authenticator'}:input.action==='verify'?{challenge_id:input.challengeId,code:input.code}:input.action==='challenge'?{}:undefined;
 let result:Response;
 try{result=await fetch(new URL(endpoint,url),{method,headers:{apikey:key,Authorization:'Bearer '+token,...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{}),cache:'no-store',signal:AbortSignal.timeout(10000)});}
 catch{return NextResponse.json({message:'Authentication service is temporarily unavailable.'},{status:503,headers:{'Cache-Control':'no-store'}});}
 const data=await result.json().catch(()=>({}));
 if(!result.ok)return NextResponse.json({message:'Multi-factor authentication could not be completed.'},{status:result.status,headers:{'Cache-Control':'no-store'}});
 const response=NextResponse.json(input.action==='remove'?{message:'Authenticator removed.'}:data,{headers:{'Cache-Control':'no-store'}});
 if(input.action==='verify'&&typeof data.access_token==='string'&&typeof data.refresh_token==='string'){
  const options={httpOnly:true,sameSite:'strict' as const,secure:req.nextUrl.protocol==='https:',path:'/'};
  response.cookies.set('nb_access',data.access_token,{...options,maxAge:data.expires_in});
  response.cookies.set('nb_refresh',data.refresh_token,{...options,maxAge:86400*7});
 }
 return response;
}
