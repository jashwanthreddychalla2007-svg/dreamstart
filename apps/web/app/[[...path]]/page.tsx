import {notFound} from 'next/navigation';
import {Store} from '../store';
import Staff from '../staff';
import PaymentHandoffPage from '../pay';
const pages=new Set(['home','browse','product','cart','checkout','orders','account','support','favorites','service-areas','privacy','delete-account','login','reset-password','offers','about','staff','pay','notifications']);
export default async function Page({params}:{params:Promise<{path?:string[]}>}){
 const {path=[]}=await params; const page=path[0]??'home';
 if(!pages.has(page)||path.length>2||(path.length===2&&!['product','orders'].includes(page)))notFound();
 if(page==='staff'){if(path.length>1)notFound();return <Staff/>;}
 if(page==='pay'){if(path.length>1)notFound();return <PaymentHandoffPage/>;}
 return <Store page={page} id={path[1]}/>;
}
