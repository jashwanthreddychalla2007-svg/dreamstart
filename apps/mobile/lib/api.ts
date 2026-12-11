import * as SecureStore from 'expo-secure-store';
import {client} from '@nightbite/client';
import {refreshAccessToken} from './auth';

const origin=process.env.EXPO_PUBLIC_API_ORIGIN||'http://10.0.2.2:4100';
async function persistedFetch(input:RequestInfo|URL,init?:RequestInit){
 const headers=new Headers(init?.headers);
 const guest=await SecureStore.getItemAsync('nb_guest');
 if(guest&&/^[a-f0-9]{64}$/.test(guest))headers.set('Cookie','nb_guest='+guest);
 const token=await SecureStore.getItemAsync('nb_access');
 if(token)headers.set('Authorization','Bearer '+token);
 let response=await fetch(input,{...init,headers,credentials:'omit'});
 if(response.status===401&&await SecureStore.getItemAsync('nb_refresh')){
  try{await refreshAccessToken();const fresh=await SecureStore.getItemAsync('nb_access');if(fresh){headers.set('Authorization','Bearer '+fresh);headers.delete('Cookie');response=await fetch(input,{...init,headers,credentials:'omit'});}}catch{}
 }
 const cookie=response.headers.get('set-cookie')??'';
 const match=cookie.match(/(?:^|[,;\s])nb_guest=([a-f0-9]{64})/);
 if(match)await SecureStore.setItemAsync('nb_guest',match[1]);
 return response;
}

export const api=client(origin+'/api/v1',async()=>(await SecureStore.getItemAsync('nb_access'))??undefined,persistedFetch);
