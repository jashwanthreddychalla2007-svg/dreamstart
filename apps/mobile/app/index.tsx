import {Link} from 'expo-router';
import {useEffect,useState} from 'react';
import {Pressable,ScrollView,StyleSheet,Text,View} from 'react-native';
import {SafeAreaView} from 'react-native-safe-area-context';
import {api} from '../lib/api';

const orange='#FF6B00', ink='#FFFFFF', surface='#222222';
export default function Home(){
 const [count,setCount]=useState(0);
 useEffect(()=>{let active=true;api.cart().then(c=>active&&setCount(c.lines.reduce((n,l)=>n+l.qty,0))).catch(()=>{});return()=>{active=false;};},[]);
 return <SafeAreaView style={styles.safe}><ScrollView contentContainerStyle={styles.page}>
  <View style={styles.header}><Text style={styles.mark}>N</Text><Text style={styles.wordmark}>NIGHTBITE</Text><Link href="/cart" style={styles.cart}>Bag · {count}</Link></View>
  <Text style={styles.eyebrow}>CAMPUS PANTRY & KITCHEN</Text>
  <Text accessibilityRole="header" style={styles.title}>Every craving. <Text style={styles.orange}>One place.</Text></Text>
  <Text style={styles.copy}>Browse the test menu, save a cart and follow order status from one account.</Text>
  <Link href="/browse" asChild><Pressable style={styles.primary}><Text style={styles.primaryText}>Browse the menu  →</Text></Pressable></Link>
  <View style={styles.notice}><Text style={styles.noticeTitle}>BH13 pilot proposal</Text><Text style={styles.copy}>Service is awaiting written university permission. Synthetic test ordering is available through the local web app.</Text></View>
  <View style={styles.tabs}><Link href="/browse" asChild><Pressable><Text style={styles.tab}>Browse</Text></Pressable></Link><Link href="/orders" asChild><Pressable><Text style={styles.tab}>Orders</Text></Pressable></Link><Link href="/account" asChild><Pressable><Text style={styles.tab}>Account</Text></Pressable></Link></View>
 </ScrollView></SafeAreaView>;
}
const styles=StyleSheet.create({safe:{flex:1,backgroundColor:'#101010'},page:{padding:24,gap:18},header:{flexDirection:'row',alignItems:'center',gap:10},mark:{backgroundColor:orange,color:'#17110C',fontWeight:'900',fontSize:25,paddingHorizontal:11,paddingVertical:4,borderRadius:10},wordmark:{color:ink,fontWeight:'900',fontSize:22,fontStyle:'italic',letterSpacing:-1},cart:{marginLeft:'auto',color:ink,backgroundColor:surface,borderRadius:18,paddingHorizontal:12,paddingVertical:7},eyebrow:{color:'#FFC857',fontSize:11,letterSpacing:1.5,marginTop:80},title:{color:ink,fontSize:50,fontWeight:'900',lineHeight:58,letterSpacing:-2},orange:{color:orange},copy:{color:'#C3BBB5',fontSize:15,lineHeight:23},primary:{backgroundColor:orange,padding:16,borderRadius:11,alignItems:'center'},primaryText:{color:'#17110C',fontWeight:'800',fontSize:16},notice:{backgroundColor:surface,borderRadius:16,padding:18,gap:7,borderWidth:1,borderColor:'#49433E'},noticeTitle:{color:ink,fontWeight:'800',fontSize:17},tabs:{flexDirection:'row',gap:24,paddingTop:18},tab:{color:'#FFC857',fontWeight:'700',textDecorationLine:'underline'}});
