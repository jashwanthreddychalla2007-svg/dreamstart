import {Link,router} from 'expo-router';
import {useEffect,useState} from 'react';
import {Linking,Pressable,ScrollView,StyleSheet,Text,TextInput,View} from 'react-native';
import {SafeAreaView} from 'react-native-safe-area-context';
import {auth} from '../lib/auth';

export default function ResetPassword(){
 const [ready,setReady]=useState(false),[password,setPassword]=useState(''),[confirm,setConfirm]=useState(''),[notice,setNotice]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 useEffect(()=>{
  let active=true;
  async function receive(url:string|null|undefined){
   if(!url)return;
   try{const parsed=new URL(url),params=new URLSearchParams(parsed.hash.slice(1)),access=params.get('access_token'),refresh=params.get('refresh_token'),type=params.get('type');
    if(!access||type&&type!=='recovery')return;
    await auth.setRecoverySession(access,refresh??undefined);if(active){setReady(true);setError('');setNotice('Recovery link verified. Choose a new password.');}
   }catch(e){if(active)setError(e instanceof Error?e.message:'Password recovery link could not be verified.');}
  }
  Linking.getInitialURL().then(receive);const listener=Linking.addEventListener('url',event=>receive(event.url));return()=>{active=false;listener.remove();};
 },[]);
 async function submit(){setBusy(true);setError('');setNotice('');try{if(password!==confirm)throw Error('The passwords do not match.');await auth.updatePassword(password);setPassword('');setConfirm('');setNotice('Password updated. You can now sign in.');}catch(e){setError(e instanceof Error?e.message:'Password could not be updated.');}finally{setBusy(false);}}
 return <SafeAreaView style={s.safe}><ScrollView contentContainerStyle={s.page}><Link href="/login" style={s.link}>← Account access</Link><Text accessibilityRole="header" style={s.title}>Reset password</Text><View style={s.card}><Text style={s.copy}>{ready?'Choose a new password for your account.':'Open the password reset link from your email on this device.'}</Text>{error?<Text accessibilityRole="alert" style={s.error}>{error}</Text>:null}{notice?<Text accessibilityRole="status" style={s.notice}>{notice}</Text>:null}{ready&&<><TextInput accessibilityLabel="New password" autoComplete="new-password" secureTextEntry value={password} onChangeText={setPassword} placeholder="New password" placeholderTextColor="#948A83" style={s.input}/><TextInput accessibilityLabel="Confirm new password" autoComplete="new-password" secureTextEntry value={confirm} onChangeText={setConfirm} placeholder="Confirm new password" placeholderTextColor="#948A83" style={s.input}/><Pressable disabled={busy||password.length<10||confirm.length<10} onPress={submit} style={[s.button,(busy||password.length<10||confirm.length<10)&&s.disabled]}><Text style={s.buttonText}>{busy?'Updating…':'Save new password'}</Text></Pressable></>}</View></ScrollView></SafeAreaView>;
}
const s=StyleSheet.create({safe:{flex:1,backgroundColor:'#101010'},page:{padding:24,gap:16},link:{color:'#FFC857',fontWeight:'800'},title:{color:'#FFF9F1',fontSize:36,fontWeight:'900'},card:{backgroundColor:'#222',borderRadius:16,padding:17,gap:14,borderWidth:1,borderColor:'#49433E'},copy:{color:'#C3BBB5',fontSize:15,lineHeight:23},input:{backgroundColor:'#171717',color:'#FFF9F1',borderRadius:12,padding:14,borderWidth:1,borderColor:'#49433E'},button:{backgroundColor:'#FF6B00',padding:15,borderRadius:12,alignItems:'center'},buttonText:{color:'#17110C',fontWeight:'900'},disabled:{opacity:.45},error:{color:'#FFB4A9'},notice:{color:'#FFD7A5'}});
