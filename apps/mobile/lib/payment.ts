import {Linking} from 'react-native';
import {api} from './api';

export async function openOrderPayment(orderId:string){
 const handoff=await api.createPaymentHandoff(orderId);
 const configured=process.env.EXPO_PUBLIC_WEB_ORIGIN;
 if(!configured)throw Error('Secure checkout is not configured. Set EXPO_PUBLIC_WEB_ORIGIN and retry from this order.');
 let origin:URL;
 try{origin=new URL(configured);}catch{throw Error('The configured checkout website address is invalid.');}
 const localHosts=['localhost','127.0.0.1','10.0.2.2'];
 if(!['https:','http:'].includes(origin.protocol)||origin.username||origin.password||(origin.protocol==='http:'&&(!__DEV__||!localHosts.includes(origin.hostname))))throw Error('The checkout website must use HTTPS outside local development.');
 const url=new URL('/pay',origin);
 url.hash=new URLSearchParams({handoff:handoff.ticket}).toString();
 await Linking.openURL(url.toString());
}
