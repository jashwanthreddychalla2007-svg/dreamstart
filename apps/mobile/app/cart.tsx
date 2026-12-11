import {Link,router} from 'expo-router';
import {useEffect,useMemo,useState} from 'react';
import {Pressable,ScrollView,StyleSheet,Text,View} from 'react-native';
import {SafeAreaView} from 'react-native-safe-area-context';
import type {Line,Product,Zone} from '@nightbite/client';
import {api} from '../lib/api';

function uuid(){return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g,c=>{const r=Math.random()*16|0;return(c==='x'?r:(r&3|8)).toString(16);});}
export default function Cart(){
 const [zones,setZones]=useState<Zone[]>([]),[zoneId,setZone]=useState(''),[lines,setLines]=useState<Line[]>([]),[items,setItems]=useState<Product[]>([]),[point,setPoint]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState('');
 useEffect(()=>{let active=true;(async()=>{const [z,c]=await Promise.all([api.zones(),api.cart()]);if(!active)return;setZones(z);const zone=z.find(x=>x.enabled)??z[0];if(zone)setZone(zone.id);setLines(c.lines);})().catch(e=>active&&setError(e.message));return()=>{active=false;};},[]);
 useEffect(()=>{if(!zoneId)return;let active=true;api.products(zoneId).then(p=>active&&setItems(p)).catch(e=>active&&setError(e.message));return()=>{active=false;};},[zoneId]);
 const zone=zones.find(z=>z.id===zoneId),byId=useMemo(()=>new Map(items.map(p=>[p.id,p])),[items]);
 const subtotal=lines.reduce((n,l)=>n+(byId.get(l.id)?.price_paise??0)*l.qty,0),fee=zone?.delivery_paise??0;
 async function quantity(line:Line,delta:number){const next=lines.map(x=>x.id===line.id?{...x,qty:x.qty+delta}:x).filter(x=>x.qty>0);setLines(next);try{await api.saveCart(next);}catch(e){setError(e instanceof Error?e.message:'Cart update failed');}}
 async function checkout(){setBusy(true);setError('');try{if(!zone||!point)throw Error('Select a handover point.');const order=await api.checkout({key:uuid(),zone:zone.id,point,lines,expected:subtotal+fee});router.push(('/orders/'+order.id) as any);}catch(e){setError(e instanceof Error?e.message:'Checkout failed');}finally{setBusy(false);}}
 return <SafeAreaView style={s.safe}><View style={s.header}><Link href="/browse" style={s.link}>← Menu</Link><Link href="/orders" style={s.link}>Orders</Link></View><ScrollView contentContainerStyle={s.page}><Text accessibilityRole="header" style={s.title}>Your cart</Text>{error?<Text accessibilityRole="alert" style={s.error}>{error}</Text>:null}
  {!lines.length?<View style={s.panel}><Text style={s.copy}>Your cart is empty.</Text><Link href="/browse" style={s.link}>Browse the menu →</Link></View>:<>
   {lines.map(l=>{const p=byId.get(l.id);return <View key={l.id} style={s.panel}><Text style={s.name}>{p?.name??'Unavailable product'}</Text><Text style={s.copy}>{p?`₹${(p.price_paise/100).toFixed(2)} each`:'Remove this product to continue'}</Text><View style={s.between}><Text style={s.copy}>Quantity {l.qty}</Text><View style={s.stepper}><Pressable onPress={()=>quantity(l,-1)}><Text style={s.step}>−</Text></Pressable><Pressable disabled={!p||l.qty>=p.available||l.qty>=30} onPress={()=>quantity(l,1)}><Text style={s.step}>＋</Text></Pressable></View></View></View>;})}
   <View style={s.panel}><Text style={s.name}>Order summary</Text><View style={s.between}><Text style={s.copy}>Items</Text><Text style={s.copy}>₹{(subtotal/100).toFixed(2)}</Text></View><View style={s.between}><Text style={s.copy}>Delivery</Text><Text style={s.copy}>₹{(fee/100).toFixed(2)}</Text></View><View style={s.between}><Text style={s.total}>Total</Text><Text style={s.total}>₹{((subtotal+fee)/100).toFixed(2)}</Text></View>
    {zone?.min_paise? <Text style={s.copy}>Minimum items total: ₹{(zone.min_paise/100).toFixed(2)}</Text>:null}
    <Text style={s.label}>Choose a handover point</Text>{zone?.points.map(p=><Pressable key={p.id} onPress={()=>setPoint(p.id)} style={[s.point,point===p.id&&s.selected]}><Text style={s.copy}>{point===p.id?'●  ':'○  '}{p.name}</Text></Pressable>)}
    <Text style={s.copy}>This creates a ten-minute test reservation. Complete payment from the configured secure checkout before it expires.</Text>
    <Pressable disabled={busy||!point||lines.some(l=>!byId.has(l.id))||subtotal<(zone?.min_paise??0)} onPress={checkout} style={[s.button,(busy||!point||lines.some(l=>!byId.has(l.id))||subtotal<(zone?.min_paise??0))&&s.disabled]}><Text style={s.buttonText}>{busy?'Reserving…':'Reserve test order'}</Text></Pressable>
   </View>
  </>}
 </ScrollView></SafeAreaView>;
}
const s=StyleSheet.create({safe:{flex:1,backgroundColor:'#101010'},header:{padding:22,flexDirection:'row',justifyContent:'space-between'},page:{padding:22,paddingBottom:50,gap:15},title:{color:'#FFF9F1',fontSize:34,fontWeight:'900'},panel:{backgroundColor:'#222',borderRadius:16,padding:17,gap:12,borderWidth:1,borderColor:'#49433E'},name:{color:'#FFF9F1',fontSize:18,fontWeight:'800'},copy:{color:'#C3BBB5',fontSize:14,lineHeight:21},label:{color:'#FFF9F1',fontWeight:'800',paddingTop:6},link:{color:'#FFC857',fontWeight:'800'},between:{flexDirection:'row',alignItems:'center',justifyContent:'space-between'},stepper:{flexDirection:'row',gap:18},step:{color:'#FFC857',fontSize:24,fontWeight:'900'},total:{color:'#FFF9F1',fontSize:17,fontWeight:'900'},point:{padding:11,borderWidth:1,borderColor:'#49433E',borderRadius:10},selected:{borderColor:'#FF6B00',backgroundColor:'#3A2415'},button:{backgroundColor:'#FF6B00',padding:15,borderRadius:12,alignItems:'center',marginTop:5},buttonText:{color:'#17110C',fontWeight:'900'},disabled:{opacity:.45},error:{color:'#FFB4A9'}});
