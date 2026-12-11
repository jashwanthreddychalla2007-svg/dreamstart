import {Link,useFocusEffect} from 'expo-router';
import {useCallback,useState} from 'react';
import {Pressable,ScrollView,StyleSheet,Text,View} from 'react-native';
import {SafeAreaView} from 'react-native-safe-area-context';
import {api} from '../lib/api';

export default function Notifications(){
 const [rows,setRows]=useState<Awaited<ReturnType<typeof api.notifications>>>([]),[error,setError]=useState('');
 useFocusEffect(useCallback(()=>{let active=true;const refresh=()=>api.notifications().then(x=>active&&setRows(x)).catch(e=>active&&setError(e.message));refresh();const timer=setInterval(refresh,15000);return()=>{active=false;clearInterval(timer);};},[]));
 async function markRead(id:string){try{await api.readNotification(id);setRows(current=>current.map(x=>x.id===id?{...x,read_at:new Date().toISOString()}:x));}catch(e){setError(e instanceof Error?e.message:'Could not update notification.');}}
 return <SafeAreaView style={s.safe}><ScrollView contentContainerStyle={s.page}><Link href="/account" style={s.link}>← Account</Link><Text accessibilityRole="header" style={s.title}>Order updates</Text>{!!error&&<Text accessibilityRole="alert" style={s.error}>{error}</Text>}{rows.length?rows.map(row=><View key={row.id} style={[s.card,!row.read_at&&s.unread]}><Text style={s.heading}>{row.title}</Text><Text style={s.copy}>{row.body}</Text><Text style={s.date}>{new Date(row.created_at).toLocaleString()}</Text><View style={s.actions}>{row.order_id&&<Link href={('/orders/'+row.order_id) as any} style={s.link}>View order →</Link>}{!row.read_at&&<Pressable onPress={()=>markRead(row.id)}><Text style={s.link}>Mark as read</Text></Pressable>}</View></View>):<View style={s.card}><Text style={s.copy}>No order updates yet.</Text><Link href="/browse" style={s.link}>Browse the menu →</Link></View>}</ScrollView></SafeAreaView>;
}
const s=StyleSheet.create({safe:{flex:1,backgroundColor:'#101010'},page:{padding:22,gap:14},title:{color:'#FFF9F1',fontSize:34,fontWeight:'900'},link:{color:'#FFC857',fontWeight:'800'},card:{backgroundColor:'#222',borderRadius:15,padding:15,gap:9,borderWidth:1,borderColor:'#49433E'},unread:{borderColor:'#FF6B00'},heading:{color:'#FFF9F1',fontSize:17,fontWeight:'800'},copy:{color:'#C3BBB5',lineHeight:21},date:{color:'#948A83',fontSize:12},actions:{flexDirection:'row',justifyContent:'space-between'},error:{color:'#FFB4A9'}});
