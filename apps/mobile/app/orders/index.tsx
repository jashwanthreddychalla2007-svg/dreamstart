import {Link,useFocusEffect} from 'expo-router';
import {useCallback,useState} from 'react';
import {ScrollView,StyleSheet,Text,View} from 'react-native';
import {SafeAreaView} from 'react-native-safe-area-context';
import type {Order} from '@nightbite/client';
import {api} from '../../lib/api';
export default function Orders(){
 const [orders,setOrders]=useState<Order[]>([]),[error,setError]=useState('');
 useFocusEffect(useCallback(()=>{let active=true;const refresh=()=>api.orders().then(x=>active&&setOrders(x)).catch(e=>active&&setError(e.message));refresh();const timer=setInterval(refresh,12000);return()=>{active=false;clearInterval(timer);};},[]));
 return <SafeAreaView style={s.safe}><ScrollView contentContainerStyle={s.page}><Link href="/browse" style={s.link}>← Menu</Link><Text accessibilityRole="header" style={s.title}>Your orders</Text>{error?<Text accessibilityRole="alert" style={s.error}>{error}</Text>:null}{orders.length?orders.map(o=><Link key={o.id} href={('/orders/'+o.id) as any} style={s.card}><View><Text style={s.state}>{o.state.replaceAll('_',' ')}</Text><Text style={s.meta}>{new Date(o.created_at).toLocaleString()}</Text></View><Text style={s.amount}>₹{(o.total/100).toFixed(2)}</Text></Link>):<View style={s.card}><Text style={s.meta}>No orders yet.</Text><Link href="/browse" style={s.link}>Browse the menu →</Link></View>}</ScrollView></SafeAreaView>;
}
const s=StyleSheet.create({safe:{flex:1,backgroundColor:'#101010'},page:{padding:22,gap:16},link:{color:'#FFC857',fontWeight:'800'},title:{color:'#FFF9F1',fontSize:34,fontWeight:'900'},card:{backgroundColor:'#222',borderRadius:15,padding:16,flexDirection:'row',justifyContent:'space-between',alignItems:'center',gap:12},state:{color:'#FFF9F1',fontWeight:'800',fontSize:17,textTransform:'capitalize'},meta:{color:'#C3BBB5',fontSize:13,marginTop:5},amount:{color:'#FFC857',fontWeight:'900'},error:{color:'#FFB4A9'}});
