import {View,div} from 'gpui-kit';
import {WebView, WebViewState} from 'gpui-component';
const base='http://127.0.0.1:47946/';
const note=x=>void fetch(base+x).catch(e=>console.log(String(e)));
export default class Probe extends View {
 init(_,cx){this.mode=0;}
 render(cx){this.web ??= WebViewState(base);let m=this.mode;
 const root=div().size_full().relative().child(div().id('toggle').w(450).h(75).child('WebView2 input test: '+m).on_click((_,cx)=>{this.mode=(m+1)%4;note('mode'+this.mode);cx.notify()}));
 if(m%2)root.child(div().absolute().top(90).left(20).w(450).h(300).id('behind').child('Normal space').on_click(()=>note('behind'+m)));
 if(this.web && m!==1)root.child(div().absolute().top(90).left(20).w(m===3?0:450).h(m===3?0:300).overflow_hidden().child(WebView.new(this.web).size_full().on_message(()=>note('page'+m))));
 return root;
 }
}
