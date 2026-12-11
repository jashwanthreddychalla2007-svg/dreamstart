import {Link} from 'expo-router';
import {useEffect,useState} from 'react';
import {Pressable,ScrollView,StyleSheet,Switch,Text,View} from 'react-native';
import {SafeAreaView} from 'react-native-safe-area-context';
import type {Appearance} from '@nightbite/client';
import {api} from '../lib/api';
export default function Account(){
 const [theme,setTheme]=useState<Appearance>('midnight'),[marketing,setMarketing]=useState(false),[transactional,setTransactional]=useState(true),[notice,setNotice]=useState('');
 useEffect(()=>{api.prefs().then(p=>{setTheme(p.theme);setMarketing(p.marketing);setTransactional(p.transactional);}).catch(e=>setNotice(e.message));},[]);
 async function save(next={theme,marketing,transactional}){setTheme(next.theme);setMarketing(next.marketing);setTransactional(next.transactional);try{await api.savePrefs(next.theme,next.marketing,next.transactional);setNotice('Preferences saved.');}catch(e){setNotice(e instanceof Error?e.message:'Could not save preferences.');}}
 return <SafeAreaView style={s.safe}><ScrollView contentContainerStyle={s.page}><Link href="/" style={s.link}>← Home</Link><Text accessibilityRole="header" style={s.title}>Your account</Text><Text style={s.copy}>The preview keeps a device-safe guest session and account preferences. Managed sign-in and verified account recovery must be configured before launch.</Text>{notice?<Text style={s.notice}>{notice}</Text>:null}
  <View style={s.card}><Text style={s.heading}>Appearance</Text>{(['midnight','modern','system'] as Appearance[]).map(value=><Pressable key={value} onPress={()=>save({...{theme,marketing,transactional},theme:value})} style={s.choice}><Text style={s.copy}>{theme===value?'●':'○'}  {value==='midnight'?'Midnight':value==='modern'?'Modern':'Follow device'}</Text></Pressable>)}</View>
  <View style={s.card}><Text style={s.heading}>Notifications</Text><View style={s.row}><Text style={s.copy}>Order updates</Text><Switch value={transactional} onValueChange={value=>save({...{theme,marketing,transactional},transactional:value})} trackColor={{true:'#FF6B00'}}/></View><View style={s.row}><Text style={s.copy}>Offers and promotions</Text><Switch value={marketing} onValueChange={value=>save({...{theme,marketing,transactional},marketing:value})} trackColor={{true:'#FF6B00'}}/></View></View>
  <View style={s.card}><Link href="/orders" style={s.link}>Order history →</Link><Link href="/support" style={s.link}>Support and privacy requests →</Link><Link href="/browse" style={s.link}>Browse the menu →</Link></View>
 </ScrollView></SafeAreaView>;
}
const s=StyleSheet.create({safe:{flex:1,backgroundColor:'#101010'},page:{padding:24,gap:17},link:{color:'#FFC857',fontWeight:'800'},title:{color:'#FFF9F1',fontWeight:'900',fontSize:36},copy:{color:'#C3BBB5',fontSize:15,lineHeight:23},heading:{color:'#FFF9F1',fontSize:17,fontWeight:'900'},card:{padding:17,backgroundColor:'#222',borderRadius:16,gap:14,borderWidth:1,borderColor:'#49433E'},choice:{paddingVertical:5},row:{flexDirection:'row',alignItems:'center',justifyContent:'space-between'},notice:{color:'#FFD7A5',lineHeight:22}});
