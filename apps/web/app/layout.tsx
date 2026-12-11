import type {Metadata} from 'next';
import '@fontsource/plus-jakarta-sans/latin-800.css';
import '@fontsource/inter/latin-400.css';
import '@fontsource/inter/latin-600.css';
import '@nightbite/tokens/theme.css';
import './style.css';
export const metadata:Metadata={title:'NIGHTBITE · Campus pantry & kitchen',description:'Browse the NIGHTBITE campus pantry and kitchen.',manifest:'/manifest.webmanifest',icons:{icon:'/mark.svg'},robots:{index:false,follow:false}};
const early="try{var t=localStorage.getItem('nb-theme')||'midnight';document.documentElement.dataset.theme=['midnight','modern','system'].includes(t)?t:'midnight'}catch{}";
export default function Layout({children}:{children:React.ReactNode}){
 return <html lang="en" suppressHydrationWarning><head><script dangerouslySetInnerHTML={{__html:early}}/></head><body>{children}</body></html>;
}
