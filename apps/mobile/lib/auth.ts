import * as SecureStore from 'expo-secure-store';

const origin=process.env.EXPO_PUBLIC_SUPABASE_URL;
const key=process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
type Session={access_token?:string,refresh_token?:string};

async function authRequest(path:string,body:Record<string,string>){
 if(!origin||!key)throw new Error('Managed sign-in is not configured for this build.');
 const response=await fetch(new URL('/auth/v1/'+path,origin),{method:'POST',headers:{'Content-Type':'application/json',apikey:key},body:JSON.stringify(body)});
 const data=await response.json().catch(()=>({}));
 if(!response.ok)throw new Error(typeof data.msg==='string'?data.msg:typeof data.message==='string'?data.message:'Sign-in could not be completed.');
 if(typeof data.access_token==='string'&&typeof data.refresh_token==='string'){
  await SecureStore.setItemAsync('nb_access',data.access_token);
  await SecureStore.setItemAsync('nb_refresh',data.refresh_token);
 }
 return data as Session;
}
async function mfaRequest(path:string,method='GET',body?:Record<string,string>){
 if(!origin||!key)throw new Error('Managed sign-in is not configured for this build.');
 const token=await SecureStore.getItemAsync('nb_access');if(!token)throw new Error('Sign in before managing multi-factor authentication.');
 const response=await fetch(new URL('/auth/v1/'+path,origin),{method,headers:{apikey:key,Authorization:'Bearer '+token,...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})});
 const data=await response.json().catch(()=>({}));if(!response.ok)throw new Error(typeof data.msg==='string'?data.msg:typeof data.message==='string'?data.message:'MFA request could not be completed.');
 if(method==='POST'&&path.endsWith('/verify')&&typeof data.access_token==='string'&&typeof data.refresh_token==='string'){
  await SecureStore.setItemAsync('nb_access',data.access_token);await SecureStore.setItemAsync('nb_refresh',data.refresh_token);
 }
 return data;
}

export const auth={
 signIn:(email:string,password:string)=>authRequest('token?grant_type=password',{email,password}),
 register:(email:string,password:string)=>authRequest('signup',{email,password}),
 recover:(email:string)=>authRequest('recover?redirect_to='+encodeURIComponent('nightbite://reset-password'),{email}),
 async setRecoverySession(accessToken:string,refreshToken?:string){
  if(!origin||!key||accessToken.length<20||accessToken.length>8192)throw new Error('Password recovery link is invalid or expired.');
  const response=await fetch(new URL('/auth/v1/user',origin),{headers:{apikey:key,Authorization:'Bearer '+accessToken}});
  if(!response.ok)throw new Error('Password recovery link is invalid or expired.');
  await SecureStore.setItemAsync('nb_access',accessToken);
  if(refreshToken)await SecureStore.setItemAsync('nb_refresh',refreshToken);
 },
 async updatePassword(password:string){
  if(password.length<10||password.length>128)throw new Error('Use a password between 10 and 128 characters.');
  if(!origin||!key)throw new Error('Managed sign-in is not configured for this build.');
  const token=await SecureStore.getItemAsync('nb_access');if(!token)throw new Error('Open a current password recovery link first.');
  const response=await fetch(new URL('/auth/v1/user',origin),{method:'PUT',headers:{'Content-Type':'application/json',apikey:key,Authorization:'Bearer '+token},body:JSON.stringify({password})});
  const data=await response.json().catch(()=>({}));if(!response.ok)throw new Error(typeof data.msg==='string'?data.msg:'Password could not be changed.');
 },
 async refresh(){return refreshAccessToken();},
 listFactors:()=>mfaRequest('factors'),
 enroll:()=>mfaRequest('factors','POST',{factor_type:'totp',friendly_name:'NIGHTBITE staff authenticator'}),
 challenge:(id:string)=>mfaRequest('factors/'+encodeURIComponent(id)+'/challenge','POST',{}),
 verify:(id:string,challengeId:string,code:string)=>mfaRequest('factors/'+encodeURIComponent(id)+'/verify','POST',{challenge_id:challengeId,code}),
 removeFactor:(id:string)=>mfaRequest('factors/'+encodeURIComponent(id),'DELETE'),
 async signOut(){const token=await SecureStore.getItemAsync('nb_access');try{if(origin&&key&&token)await fetch(new URL('/auth/v1/logout',origin),{method:'POST',headers:{apikey:key,Authorization:'Bearer '+token}});}finally{await SecureStore.deleteItemAsync('nb_access');await SecureStore.deleteItemAsync('nb_refresh');}}
};

export async function refreshAccessToken(){
 const token=await SecureStore.getItemAsync('nb_refresh');if(!token)throw new Error('Sign in again to continue.');return authRequest('token?grant_type=refresh_token',{refresh_token:token});
}
