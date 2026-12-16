'use client';
import BackToDashbook from './components/BackToDashbook';
import {useEffect,useMemo,useRef,useState} from 'react';

const CTE_LOGO="/icon.svg";

const LOCAL_IMAGE_DB='cteEmergencyImagesV1';
const LOCAL_IMAGE_STORE='images';
const LOCAL_IMAGE_PREFIX='local-image:';

function openLocalImageDb(){
  return new Promise((resolve,reject)=>{
    const req=indexedDB.open(LOCAL_IMAGE_DB,1);
    req.onupgradeneeded=()=>{if(!req.result.objectStoreNames.contains(LOCAL_IMAGE_STORE))req.result.createObjectStore(LOCAL_IMAGE_STORE)};
    req.onsuccess=()=>resolve(req.result);
    req.onerror=()=>reject(req.error||new Error('IndexedDB unavailable'));
  });
}
async function getLocalImageUrl(productId){
  if(typeof window==='undefined')return '';
  const db=await openLocalImageDb();
  const blob=await new Promise((resolve,reject)=>{
    const tx=db.transaction(LOCAL_IMAGE_STORE,'readonly');
    const req=tx.objectStore(LOCAL_IMAGE_STORE).get(productId);
    req.onsuccess=()=>resolve(req.result||null);
    req.onerror=()=>reject(req.error||new Error('Local image read failed'));
  });
  db.close();
  return blob?URL.createObjectURL(blob):'';
}
async function hydrateEmergencyImages(catalog){
  const n=JSON.parse(JSON.stringify(catalog));
  for(const s of n?.sections||[]){
    for(const r of s.rows||[]){
      const image=String(r.image||'');
      if(image.startsWith(LOCAL_IMAGE_PREFIX)){
        try{
          const url=await getLocalImageUrl(image.slice(LOCAL_IMAGE_PREFIX.length));
          if(url)r.image=url;
        }catch{}
      }
    }
  }
  return n;
}

function money(v){
  if(v===null||v===undefined||v==='') return '';
  if(v==='/'||String(v).includes('%')) return v;
  const n=Number(v);
  return Number.isFinite(n)?n.toLocaleString('en-US'):v;
}

export default function Home(){
  const [data,setData]=useState(null);
  const [q,setQ]=useState('');
  const [viewer,setViewer]=useState(null);
  const [slide,setSlide]=useState(0);
  const [zoom,setZoom]=useState(1);
  const [selectMode,setSelectMode]=useState(false);
  const [selected,setSelected]=useState({});
  const [printMode,setPrintMode]=useState(null);
  const [printSnapshot,setPrintSnapshot]=useState(null);
  const [selectedColumnKeys,setSelectedColumnKeys]=useState(['retail','installer','wholesale','packageDiscount','repeatDiscount','specialDiscount']);
  const [currencyDisplay,setCurrencyDisplay]=useState('both');
  const [todayRate,setTodayRate]=useState('');
  const [settingsOpen,setSettingsOpen]=useState(false);
  const [headerEditOpen,setHeaderEditOpen]=useState(false);
  const [headerOverrides,setHeaderOverrides]=useState({});
  const [headerDraft,setHeaderDraft]=useState({title:'',validity:'',note:''});
  const [shareOpen,setShareOpen]=useState(false);
  const [shareCustomer,setShareCustomer]=useState('');
  const [shareExpiry,setShareExpiry]=useState('7');
  const [shareOptions,setShareOptions]=useState({
    images:true,remarks:true,datasheets:true,rate:false,print:true,companyDetails:true
  });
  const [shareResult,setShareResult]=useState(null);
  const [shareMsg,setShareMsg]=useState('');
  const stageRef=useRef(null);
  const toolbarRef=useRef(null);
  const dragRef=useRef(null);

  useEffect(()=>{
    fetch('/api/catalog',{cache:'no-store'}).then(r=>{if(r.status===401){window.location.replace('/login?next=/');throw new Error('Unauthorized')}if(!r.ok)throw new Error('Catalog unavailable');return r.json()}).then(async j=>{
      const source=j;
      setData(source);
      const saved=typeof window!=='undefined'?window.localStorage.getItem('cteTodayCnyMmkRate'):'';
      setTodayRate(saved||String(source.rate||''));
      if(typeof window!=='undefined'){
        try{
          const h=JSON.parse(window.localStorage.getItem('cteStaffHeaderOverrides')||'{}');
          setHeaderOverrides(h&&typeof h==='object'?h:{});
        }catch{
          setHeaderOverrides({});
        }
      }
    })
  },[]);

  useEffect(()=>{
    if(!data||typeof window==='undefined')return;
    const params=new URLSearchParams(window.location.search);
    if(params.get('share')!=='true')return;
    setShareOpen(true);
    setShareResult(null);
    setShareMsg('');
    window.history.replaceState({},'',window.location.pathname);
  },[data]);

  useEffect(()=>{
    const done=()=>{setPrintMode(null);setPrintSnapshot(null)};
    window.addEventListener('afterprint',done);
    return ()=>window.removeEventListener('afterprint',done);
  },[]);

  useEffect(()=>{
    if(!settingsOpen) return;
    const onKey=e=>{if(e.key==='Escape') setSettingsOpen(false)};
    window.addEventListener('keydown',onKey);
    const old=document.body.style.overflow;
    document.body.style.overflow='hidden';
    return ()=>{
      window.removeEventListener('keydown',onKey);
      document.body.style.overflow=old;
    };
  },[settingsOpen]);

  useEffect(()=>{
    setZoom(1);
    requestAnimationFrame(()=>{
      if(stageRef.current){
        stageRef.current.scrollLeft=0;
        stageRef.current.scrollTop=0;
      }
    });
  },[slide,viewer?.product?.id]);

  const sections=useMemo(()=>!data?[]:data.sections.map(s=>({
    ...s,
    rows:s.rows.filter(r=>r.visible!==false && r.archived!==true && (!q || (r.spec+' '+r.remarks).toLowerCase().includes(q.toLowerCase())))
  })).filter(s=>s.rows.length),[data,q]);

  const visibleIds=useMemo(()=>sections.flatMap(s=>s.rows.map(r=>r.id)),[sections]);

  const labels={
    no:data?.labels?.no||'No.',
    product:data?.labels?.product||'Product Specification',
    preview:data?.labels?.preview||'Preview',
    remarks:data?.labels?.remarks||'Remarks'
  };

  const rate1Label=data?.rateLabel1||'CNY / MMK';
  const displayTitle=headerOverrides.title||data?.title||'CTE Price List';
  const displayValidity=headerOverrides.validity||data?.validity||'';
  const displayNote=headerOverrides.note||data?.note||'';

  function sectionColumns(section){
    if(Array.isArray(section.columns)) return section.columns;
    return (section.heads||[]).map((label,i)=>({
      key:['retail','installer','wholesale','rebate'][i]||('value'+i),
      label,
      type:i<3?'price':'discount'
    }));
  }

  function visibleColumns(section){
    return sectionColumns(section).filter(col=>selectedColumnKeys.includes(col.key));
  }

  function toggleColumn(key){
    setSelectedColumnKeys(keys=>keys.includes(key)?keys.filter(k=>k!==key):[...keys,key]);
  }

  function selectAllColumns(){
    const keys=Array.from(new Set((data?.sections||[]).flatMap(s=>sectionColumns(s).map(c=>c.key))));
    setSelectedColumnKeys(keys);
  }

  function clearColumns(){
    setSelectedColumnKeys([]);
  }

  const columnChoices=useMemo(()=>{
    if(!data) return [];
    const map=new Map();
    for(const section of data.sections||[]){
      for(const col of sectionColumns(section)){
        if(!map.has(col.key)) map.set(col.key,{key:col.key,label:col.label,type:col.type});
      }
    }
    return Array.from(map.values());
  },[data]);

  function renderValue(row,col,print=false){
    const v=row?.[col.key];
    return col.type==='price'?dualPrice(v,print):<span className={print?'discount-value discount-value-print':'discount-value'}>{v||''}</span>;
  }


  function updateTodayRate(v){
    setTodayRate(v);
    if(typeof window!=='undefined') window.localStorage.setItem('cteTodayCnyMmkRate',v);
  }

  function openHeaderEditor(){
    setHeaderDraft({
      title:displayTitle,
      validity:displayValidity,
      note:displayNote
    });
    setHeaderEditOpen(true);
  }

  function saveHeaderEdits(){
    const next={
      title:String(headerDraft.title||'').trim(),
      validity:String(headerDraft.validity||'').trim(),
      note:String(headerDraft.note||'').trim()
    };
    setHeaderOverrides(next);
    if(typeof window!=='undefined')window.localStorage.setItem('cteStaffHeaderOverrides',JSON.stringify(next));
    setHeaderEditOpen(false);
  }

  function resetHeaderEdits(){
    setHeaderOverrides({});
    setHeaderDraft({
      title:data?.title||'CTE Price List',
      validity:data?.validity||'',
      note:data?.note||''
    });
    updateTodayRate(String(data?.rate||''));
    if(typeof window!=='undefined')window.localStorage.removeItem('cteStaffHeaderOverrides');
  }

  function dualPrice(v,print=false){
    if(v===null||v===undefined||v==='') return '';
    if(v==='/'||String(v).includes('%')) return <span>{v}</span>;
    const n=Number(v);
    if(!Number.isFinite(n)) return <span>{v}</span>;
    const r=Number(todayRate);
    const mmk=Number.isFinite(r)&&r>0?Math.round(n*r):null;
    return <span className={print?'dual-price dual-price-print':'dual-price'}>
      {(currencyDisplay==='cny'||currencyDisplay==='both') && <b className="price-cny">{n.toLocaleString('en-US')}{currencyDisplay==='cny'&&<small className="price-cny-suffix"> RMB</small>}</b>}
      {(currencyDisplay==='mmk'||currencyDisplay==='both') && mmk!==null && <em className="price-mmk">{mmk.toLocaleString('en-US')} <small>MMK</small></em>}
    </span>
  }

  const printSections=useMemo(()=>{
    if(!data||!printSnapshot) return [];
    const selectedIds=new Set(printSnapshot.productIds||[]);
    return data.sections.map(s=>({
      ...s,
      rows:s.rows.filter(r=>
        r.visible!==false &&
        r.archived!==true &&
        selectedIds.has(r.id)
      )
    })).filter(s=>s.rows.length);
  },[data,printSnapshot]);

  function open(r){
    const items=[
      ...(r.image?[{type:'image',url:r.image,name:'Product Photo'}]:[]),
      ...((r.datasheets||[]).map((d,i)=>({type:d.type||'file',url:d.url,name:d.name||`Datasheet ${i+1}`})))
    ];
    if(!items.length) return;
    setViewer({product:r,items});
    setSlide(0);
  }

  function setZoomLevel(next){
    setZoom(Math.max(.5,Math.min(3,next)));
  }

  function zoomBy(delta){
    setZoom(z=>Math.max(.5,Math.min(3,Number((z+delta).toFixed(2)))));
  }

  function resetViewer(){
    setZoom(1);
    requestAnimationFrame(()=>{
      if(stageRef.current){
        stageRef.current.scrollLeft=0;
        stageRef.current.scrollTop=0;
      }
    });
  }

  function onWheel(e){
    if(!viewer) return;
    e.preventDefault();
    zoomBy(e.deltaY<0?.15:-.15);
  }

  function onPointerDown(e){
    const el=stageRef.current;
    if(!el || zoom<=1) return;
    el.setPointerCapture?.(e.pointerId);
    dragRef.current={
      x:e.clientX,
      y:e.clientY,
      left:el.scrollLeft,
      top:el.scrollTop
    };
    el.classList.add('is-dragging');
  }

  function onPointerMove(e){
    const el=stageRef.current;
    const d=dragRef.current;
    if(!el||!d) return;
    el.scrollLeft=d.left-(e.clientX-d.x);
    el.scrollTop=d.top-(e.clientY-d.y);
  }

  function onPointerUp(e){
    const el=stageRef.current;
    if(el){
      el.releasePointerCapture?.(e.pointerId);
      el.classList.remove('is-dragging');
    }
    dragRef.current=null;
  }

  function toggleProduct(id){
    setSelected(s=>({...s,[id]:!s[id]}));
  }

  function selectAllVisible(){
    const next={...selected};
    visibleIds.forEach(id=>next[id]=true);
    setSelected(next);
  }

  function clearVisible(){
    const next={...selected};
    visibleIds.forEach(id=>next[id]=false);
    setSelected(next);
  }

  function scrollToolbar(e){
    const el=toolbarRef.current;
    if(!el || el.scrollWidth<=el.clientWidth) return;
    if(Math.abs(e.deltaY)>Math.abs(e.deltaX)){
      el.scrollLeft+=e.deltaY;
    }
  }

  async function createCustomerShare(){
    if(!data)return;
    const selectedIds=Object.keys(selected).filter(id=>selected[id]);
    const useSelected=selectedIds.length>0;
    const allowed=new Set(useSelected?selectedIds:visibleIds);
    const columnSet=new Set(selectedColumnKeys);

    const snapshot={
      version:1,
      title:displayTitle,
      validity:displayValidity,
      note:displayNote,
      currency:data.currency||'RMB',
      currencyDisplay,
      exchangeRate:todayRate||'',
      rateLabel:data.rateLabel1||'CNY / MMK',
      selectedColumnKeys:[...selectedColumnKeys],
      labels:{...(data.labels||{})},
      company:{
        name:data.company?.name||'CTE MYANMAR CO.,LTD',
        logo:CTE_LOGO,
        address:shareOptions.companyDetails?(data.company?.address||''):'',
        tel:shareOptions.companyDetails?(data.company?.tel||''):''
      },
      options:{...shareOptions},
      sections:(data.sections||[]).map(section=>{
        const columns=sectionColumns(section).filter(col=>columnSet.has(col.key));
        const rows=(section.rows||[]).filter(r=>r.visible!==false&&allowed.has(r.id)).map(r=>{
          const row={
            id:r.id,
            spec:r.spec,
            image:shareOptions.images?(r.image||''):'',
            remarks:shareOptions.remarks?(r.remarks||''):'',
            datasheets:shareOptions.datasheets?(r.datasheets||[]):[]
          };
          for(const col of columns)row[col.key]=r[col.key]??'';
          return row;
        });
        return {name:section.name,columns,rows};
      }).filter(s=>s.rows.length)
    };

    if(!snapshot.sections.length){
      setShareMsg('Please select at least one product.');
      return;
    }
    if(!snapshot.selectedColumnKeys.length){
      setShareMsg('Please select at least one price or discount column.');
      return;
    }

    setShareMsg('Creating secure customer link…');
    setShareResult(null);
    const r=await fetch('/api/admin/shares',{
      method:'POST',
      headers:{'content-type':'application/json'},
      body:JSON.stringify({
        snapshot,
        customerName:shareCustomer,
        expiryDays:shareExpiry
      })
    });
    const j=await r.json().catch(()=>({}));
    if(!r.ok){
      setShareMsg(r.status===401?'Please login as staff/admin first.':(j.error||'Could not create link.'));
      return;
    }
    const url=window.location.origin+'/share/'+j.token;
    setShareResult({url,expiresAt:j.expiresAt});
    setShareMsg('Customer link created.');
  }

  async function copyShareLink(){
    if(!shareResult?.url)return;
    try{
      await navigator.clipboard.writeText(shareResult.url);
      setShareMsg('Link copied.');
    }catch{
      setShareMsg('Copy the link manually below.');
    }
  }

  function beginPrint(mode){
    const availableIds=(data?.sections||[])
      .flatMap(s=>(s.rows||[]))
      .filter(r=>r.visible!==false&&r.archived!==true)
      .map(r=>r.id);

    const productIds=mode==='selected'
      ? availableIds.filter(id=>Boolean(selected[id]))
      : availableIds;

    if(mode==='selected'&&!productIds.length){
      alert('Please select at least one visible product to print.');
      return;
    }
    if(!selectedColumnKeys.length){
      alert('Please select at least one price or discount column in Display Settings.');
      return;
    }

    setPrintSnapshot({
      productIds,
      columnKeys:[...selectedColumnKeys],
      currencyDisplay,
      rate:todayRate
    });
    setPrintMode(mode);

    requestAnimationFrame(()=>{
      requestAnimationFrame(()=>{
        setTimeout(()=>window.print(),80);
      });
    });
  }

  function renderPreviewCell(r){
    const hasAssets = Boolean(r.image) || Boolean(r.datasheets?.length);
    if(!hasAssets) return <span className="no-asset">No file</span>;
    return (
      <button className="image-btn no-print" onClick={()=>open(r)}>
        <div className="thumb-frame">
          {r.image ? <img src={r.image} alt={r.spec}/> : <div className="thumb-placeholder">PDF / Datasheet</div>}
        </div>
        <span>{r.image ? labels.preview : 'Open file'}</span>
      </button>
    );
  }

  function renderPrintValue(row,col){
    const v=row?.[col.key];
    if(col.type!=='price')return <span className="discount-value discount-value-print">{v||''}</span>;
    if(v===null||v===undefined||v==='') return '';
    if(v==='/'||String(v).includes('%')) return <span>{v}</span>;
    const n=Number(v);
    if(!Number.isFinite(n)) return <span>{v}</span>;
    const display=printSnapshot?.currencyDisplay||currencyDisplay;
    const r=Number(printSnapshot?.rate||todayRate);
    const mmk=Number.isFinite(r)&&r>0?Math.round(n*r):null;
    return <span className="dual-price dual-price-print">
      {(display==='cny'||display==='both') && <b className="price-cny">{n.toLocaleString('en-US')}{display==='cny'&&<small className="price-cny-suffix"> RMB</small>}</b>}
      {(display==='mmk'||display==='both') && mmk!==null && <em className="price-mmk">{mmk.toLocaleString('en-US')} <small>MMK</small></em>}
    </span>;
  }

  function PrintDocument(){
    if(!printMode) return null;

    const discountKeys=new Set(
      (printSnapshot?.columnKeys||[]).filter(key=>['packageDiscount','repeatDiscount','specialDiscount'].includes(key))
    );

    function policyText(key,label){
      if(!discountKeys.has(key))return null;
      const values=[...new Set(
        printSections.flatMap(section=>section.rows||[])
          .map(row=>String(row?.[key]||'').trim())
          .filter(Boolean)
          .map(v=>v.replace(/%$/,''))
      )];
      if(!values.length)return null;
      const nums=values.map(Number).filter(Number.isFinite).sort((a,b)=>a-b);
      const value=nums.length===values.length
        ? (nums.length===1?nums[0]+'% OFF':nums[0]+'% – '+nums[nums.length-1]+'% OFF')
        : values.join(' / ');
      return {key,label,value};
    }

    const policies=[
      policyText('repeatDiscount','Repeat Customer'),
      policyText('specialDiscount','School / Hospital / Nursing Home / Temple'),
      policyText('packageDiscount','Package Discount')
    ].filter(Boolean);

    const heroImage=
      printSections.flatMap(section=>section.rows||[])
        .find(row=>/CIS|cabinet|storage/i.test(String(row.spec||''))&&row.image)?.image
      || printSections.flatMap(section=>section.rows||[]).find(row=>row.image)?.image
      || '';

    return <div className="print-document print-template-e" data-print-version="template-e-v1">
      <header className="pte-hero">
        <div className="pte-brand">
          <img className="pte-logo" src={logoSrc} onError={e=>{e.currentTarget.src=CTE_LOGO}} alt="CTE logo"/>
          <div className="pte-company">
            <h1>{data.company?.name||'CTE MYANMAR CO.,LTD'}</h1>
            <p>{data.company?.address}</p>
            <p>{data.company?.tel}</p>
          </div>
        </div>

        <div className="pte-title-area">
          <div className="pte-kicker">CUSTOMER PRICE LIST</div>
          <h2>{displayTitle}</h2>
          <div className="pte-meta">
            <span>▣ {displayValidity}</span>
            {todayRate&&<span>● {rate1Label}: <b>{todayRate}</b></span>}
          </div>
        </div>

        {heroImage&&<div className="pte-hero-visual"><img src={heroImage} alt=""/></div>}
      </header>

      {policies.length>0&&<section className="pte-policy">
        <div className="pte-policy-label"><span>%</span><b>Discount Policy</b></div>
        <div className="pte-policy-items">
          {policies.map(p=><div key={p.key}><span>{p.label}:</span><b>{p.value}</b>{p.key==='packageDiscount'&&<small> selected packages only</small>}</div>)}
        </div>
      </section>}

      {displayNote&&<div className="pte-note">{displayNote}</div>}

      <div className="pte-sections">
        {printSections.map((section,si)=>{
          const startNo=printSections.slice(0,si).reduce((n,x)=>n+x.rows.length,0);
          const printKeys=new Set(printSnapshot?.columnKeys||[]);
          const cols=sectionColumns(section).filter(col=>printKeys.has(col.key)&&col.type!=='discount');

          return <section className="pc-section pte-section" key={section.name}>
            <table className="pc-section-table pte-section-table" role="presentation">
              <thead>
                <tr>
                  <th>
                    <div className="pc-section-title pte-section-title">
                      <span>{String(si+1).padStart(2,'0')}</span>
                      <strong>{section.name}</strong>
                    </div>
                  </th>
                </tr>
              </thead>
              <tbody>
                {section.rows.map((r,ri)=><tr className="pc-product-row pte-product-row" key={r.id}>
                  <td>
                    <article className="pte-product-card">
                      <div className="pte-product-no">{startNo+ri+1}</div>
                      <div className="pte-product-image">
                        {r.image?<img src={r.image} alt=""/>:<div className="pte-no-image">No image</div>}
                      </div>
                      <div className="pte-product-info">
                        <h3>{r.spec}</h3>
                        {r.remarks&&<p>{r.remarks}</p>}
                      </div>
                      <div className="pte-prices" style={{'--price-cols':Math.max(cols.length,1)}}>
                        {cols.map((col,ci)=><div className={'pte-price '+(ci===1?'pte-price-featured':'')} key={col.key}>
                          <span>{col.label}</span>
                          <strong>{renderPrintValue(r,col)}</strong>
                        </div>)}
                        {!cols.length&&<div className="pte-price pte-price-empty">No price columns selected</div>}
                      </div>
                    </article>
                  </td>
                </tr>)}
              </tbody>
            </table>
          </section>
        })}
      </div>

      <footer className="pte-footer">
        <div className="pte-footer-wave"></div>
        <div className="pte-benefits">
          <div><i>✓</i><span><b>Reliable Products</b><small>Long Lifespan</small></span></div>
          <div><i>◎</i><span><b>Professional Support</b><small>Local Service</small></span></div>
          <div><i>◉</i><span><b>Integrated Solution</b><small>PV + Storage + EMS</small></span></div>
          <div><i>◆</i><span><b>Trusted Partner</b><small>for Myanmar</small></span></div>
        </div>
      </footer>
    </div>
  }

  if(!data) return <main className="shell"><a className="system-back-link no-print" href="/system">← CTE Online System</a><div className="loading">Loading CTE price list…</div></main>;

  const logoSrc=CTE_LOGO;
  const item=viewer?.items?.[slide];
  const isImage=item && (item.type==='image'||/\.(png|jpe?g|webp|gif)(\?|$)/i.test(item.url||''));

  return <>
    <main className="shell screen-content">
      <nav className="price-list-back-nav no-print" aria-label="Return navigation"><BackToDashbook/></nav>
      <header className="hero premium-hero">
        <div className="brand premium-brand">
          <div className="brand-logo-wrap">
            <img src={logoSrc} onError={e=>{e.currentTarget.src=CTE_LOGO}} alt="CTE"/>
          </div>
          <div>
            <div className="brand-eyebrow">PHOTOVOLTAIC · ENERGY STORAGE</div>
            <h1>{data.company?.name||'CTE MYANMAR CO.,LTD'}</h1>
            <p>{data.company?.address}</p>
            <p>{data.company?.tel}</p>
          </div>
        </div>
        <div className="title premium-title">
          <div className="price-list-badge">LIVE PRICE LIST</div>
          <button className="header-edit-button no-print" onClick={openHeaderEditor}>✎ Edit Header</button>
          <h2>{displayTitle}</h2>
          <div className="validity-line">{displayValidity}</div>
          <div className="rate-pills">
            {todayRate && <span><b>Today's {rate1Label}</b>{todayRate}</span>}
          </div>
          <div className="note">{displayNote}</div>
        </div>
      </header>

      <div ref={toolbarRef} className="toolbar toolbar-scroll no-print" onWheel={scrollToolbar}>
        <input className="toolbar-search" placeholder="Search product…" value={q} onChange={e=>setQ(e.target.value)}/>
        <button className={selectMode?'secondary-active':''} onClick={()=>setSelectMode(x=>!x)}>{selectMode?'Done Selecting':'Select Products'}</button>
        <button className="display-settings-btn" onClick={()=>setSettingsOpen(true)}>
          <span>Display Settings</span>
          <small>{selectedColumnKeys.length} columns · {currencyDisplay==='cny'?'CNY':currencyDisplay==='mmk'?'MMK':'CNY + MMK'}</small>
        </button>
        <button className="create-share-btn" onClick={()=>{setShareOpen(true);setShareResult(null);setShareMsg('')}}>Create Customer Link</button>
        <button onClick={()=>beginPrint('all')}>Print All</button>
        <button className="print-selected-btn" onClick={()=>beginPrint('selected')}>Print Selected</button>
        <a href="/admin">Staff Login</a>
      </div>

      {selectMode && <div className="selection-bar no-print">
        <strong>{visibleIds.filter(id=>selected[id]).length} selected</strong>
        <button onClick={selectAllVisible}>Select all visible</button>
        <button onClick={clearVisible}>Clear</button>
        <span>Select only the products you want to send to the customer.</span>
      </div>}

      {headerEditOpen && <div className="header-editor-overlay no-print" onClick={()=>setHeaderEditOpen(false)}>
        <div className="header-editor-card" onClick={e=>e.stopPropagation()}>
          <div className="header-editor-head">
            <div>
              <span>STAFF DISPLAY EDIT</span>
              <h3>Edit Price List Header</h3>
              <p>These changes affect this device, printing and customer share links only.</p>
            </div>
            <button onClick={()=>setHeaderEditOpen(false)}>×</button>
          </div>

          <div className="header-editor-fields">
            <label>Price List Title
              <input value={headerDraft.title} onChange={e=>setHeaderDraft(x=>({...x,title:e.target.value}))}/>
            </label>
            <label>Validity
              <input value={headerDraft.validity} onChange={e=>setHeaderDraft(x=>({...x,validity:e.target.value}))}/>
            </label>
            <label>Today&apos;s CNY → MMK
              <input type="number" min="0" step="0.01" value={todayRate} onChange={e=>updateTodayRate(e.target.value)}/>
            </label>
            <label className="header-note-field">Top Note
              <textarea value={headerDraft.note} onChange={e=>setHeaderDraft(x=>({...x,note:e.target.value}))}/>
            </label>
          </div>

          <div className="header-editor-info">
            Admin master data will not be changed.
          </div>

          <div className="header-editor-actions">
            <button className="header-reset" onClick={resetHeaderEdits}>Reset to Admin Default</button>
            <button className="header-cancel" onClick={()=>setHeaderEditOpen(false)}>Cancel</button>
            <button className="header-save" onClick={saveHeaderEdits}>Save</button>
          </div>
        </div>
      </div>}

      {settingsOpen && <div className="display-settings-overlay no-print" onClick={()=>setSettingsOpen(false)}>
        <div className="display-settings-sheet" onClick={e=>e.stopPropagation()}>
          <div className="settings-handle"></div>
          <div className="display-settings-head">
            <div>
              <div className="settings-kicker">PRICE LIST VIEW</div>
              <h3>Display Settings</h3>
              <p>Choose exactly what customers should see.</p>
            </div>
            <button className="settings-close" onClick={()=>setSettingsOpen(false)}>×</button>
          </div>

          <section className="settings-section">
            <div className="settings-section-title">
              <div>
                <strong>Price Columns</strong>
                <span>{selectedColumnKeys.length} selected</span>
              </div>
              <div className="settings-mini-actions">
                <button type="button" onClick={selectAllColumns}>All</button>
                <button type="button" onClick={clearColumns}>Clear</button>
              </div>
            </div>

            <div className="preset-row">
              <button type="button" onClick={()=>setSelectedColumnKeys(['retail'])}>Retail only</button>
              <button type="button" onClick={()=>setSelectedColumnKeys(['retail','installer'])}>Retail + Installer</button>
              <button type="button" onClick={()=>setSelectedColumnKeys(['retail','repeatDiscount'])}>Retail + Repeat Dis</button>
            </div>

            <div className="column-choice-grid">
              {columnChoices.map(col=>{
                const active=selectedColumnKeys.includes(col.key);
                return <button type="button" key={col.key} className={active?'column-choice active':'column-choice'} onClick={()=>toggleColumn(col.key)}>
                  <span className="choice-check">{active?'✓':''}</span>
                  <span className="choice-copy">
                    <strong>{col.label}</strong>
                    <small>{col.type==='price'?'Price column':'Discount column'}</small>
                  </span>
                </button>
              })}
            </div>
          </section>

          <section className="settings-section">
            <div className="settings-section-title">
              <div>
                <strong>Currency Display</strong>
                <span>Choose how product prices appear</span>
              </div>
            </div>
            <div className="currency-segment">
              <button className={currencyDisplay==='cny'?'active':''} onClick={()=>setCurrencyDisplay('cny')}>CNY</button>
              <button className={currencyDisplay==='mmk'?'active':''} onClick={()=>setCurrencyDisplay('mmk')}>MMK</button>
              <button className={currencyDisplay==='both'?'active':''} onClick={()=>setCurrencyDisplay('both')}>Both</button>
            </div>
          </section>

          <section className="settings-section">
            <div className="settings-section-title">
              <div>
                <strong>Today&apos;s Exchange Rate</strong>
                <span>CNY → MMK</span>
              </div>
            </div>
            <div className="settings-rate-row">
              <input type="number" min="0" step="0.01" value={todayRate} onChange={e=>updateTodayRate(e.target.value)} placeholder="e.g. 693"/>
              <button type="button" onClick={()=>updateTodayRate(String(data.rate||''))}>Use Default</button>
            </div>
          </section>

          <div className="display-settings-footer">
            <button className="settings-done" onClick={()=>setSettingsOpen(false)}>Done</button>
          </div>
        </div>
      </div>}

      {sections.map((s,si)=>{
        const startNo=sections.slice(0,si).reduce((n,x)=>n+x.rows.length,0);
        return <section key={s.name} className="section">
          <h3>{s.name}</h3>
          <div className="table-wrap customer-table-wrap">
            <table className="price-table">
              <thead>
                <tr>
                  {selectMode&&<th className="select-col no-print">✓</th>}
                  <th>{labels.no}</th>
                  <th>{labels.product}</th>
                  <th>{labels.preview}</th>
                  {visibleColumns(s).map(col=><th key={col.key}>{col.label}</th>)}
                  <th>{labels.remarks}</th>
                </tr>
              </thead>
              <tbody>
                {s.rows.map((r,ri)=>(
                  <tr key={r.id}>
                    {selectMode&&<td className="select-col no-print" data-label="Select"><input className="row-check" type="checkbox" checked={Boolean(selected[r.id])} onChange={()=>toggleProduct(r.id)}/></td>}
                    <td data-label={labels.no}>{startNo+ri+1}</td>
                    <td className="spec" data-label={labels.product}>{r.spec}</td>
                    <td className="preview-col" data-label={labels.preview}>{renderPreviewCell(r)}</td>
                    {visibleColumns(s).map(col=><td key={col.key} className={col.type==='price'?'price-cell':'discount-cell'} data-label={col.label}>{renderValue(r,col)}</td>)}
                    <td className="remarks" data-label={labels.remarks}>{r.remarks}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      })}

      <footer>{data.company?.name} · Online price list</footer>

      {shareOpen && <div className="share-overlay no-print" onClick={()=>setShareOpen(false)}>
        <div className="share-dialog" onClick={e=>e.stopPropagation()}>
          <div className="share-dialog-head">
            <div>
              <span>CUSTOMER SHARE</span>
              <h3>Create Customer Link</h3>
              <p>Only the selected products and information will be included.</p>
            </div>
            <button onClick={()=>setShareOpen(false)}>×</button>
          </div>

          <div className="share-summary">
            <div><span>Products</span><b>{Object.values(selected).filter(Boolean).length||visibleIds.length}</b></div>
            <div><span>Columns</span><b>{selectedColumnKeys.length}</b></div>
            <div><span>Currency</span><b>{currencyDisplay==='cny'?'CNY':currencyDisplay==='mmk'?'MMK':'CNY + MMK'}</b></div>
          </div>

          <div className="share-fields">
            <label>Customer / Company name (optional)
              <input value={shareCustomer} onChange={e=>setShareCustomer(e.target.value)} placeholder="e.g. ABC Solar"/>
            </label>
            <label>Link expires
              <select value={shareExpiry} onChange={e=>setShareExpiry(e.target.value)}>
                <option value="1">1 day</option>
                <option value="7">7 days</option>
                <option value="30">30 days</option>
                <option value="never">Never</option>
              </select>
            </label>
          </div>

          <div className="share-options">
            {[
              ['images','Product Images'],
              ['remarks','Remarks'],
              ['datasheets','Datasheets'],
              ['rate','Exchange Rate'],
              ['print','Print / PDF button'],
              ['companyDetails','Company Address / Phone']
            ].map(([key,label])=><label key={key} className={shareOptions[key]?'share-option active':'share-option'}>
              <input type="checkbox" checked={Boolean(shareOptions[key])} onChange={e=>setShareOptions(x=>({...x,[key]:e.target.checked}))}/>
              <span>{label}</span>
            </label>)}
          </div>

          <div className="share-security-note">
            Hidden columns are not stored in the customer share snapshot.
          </div>

          {shareResult && <div className="share-result">
            <span>Customer Link</span>
            <input readOnly value={shareResult.url}/>
            <button onClick={copyShareLink}>Copy Link</button>
            {shareResult.expiresAt&&<small>Expires: {new Date(shareResult.expiresAt).toLocaleString()}</small>}
          </div>}

          <div className="share-msg">{shareMsg}</div>
          <div className="share-actions">
            <button className="share-cancel" onClick={()=>setShareOpen(false)}>Close</button>
            <button className="share-create" onClick={createCustomerShare}>Create Link</button>
          </div>
        </div>
      </div>}

      {viewer && (
        <div className="modal no-print" onClick={()=>setViewer(null)}>
          <div className="viewer viewer-v2" onClick={e=>e.stopPropagation()}>
            <div className="viewer-head">
              <strong>{viewer.product.spec}</strong>
              <div className="viewer-actions">
                {isImage && <>
                  <button onClick={()=>zoomBy(-.2)}>−</button>
                  <span>{Math.round(zoom*100)}%</span>
                  <button onClick={()=>zoomBy(.2)}>+</button>
                  <button className="reset-view" onClick={resetViewer}>Fit</button>
                </>}
                {!isImage && item?.url && <a className="open-file-tab" href={item.url} target="_blank" rel="noreferrer">Open PDF</a>}
                <button className="close-viewer" onClick={()=>setViewer(null)}>×</button>
              </div>
            </div>

            <div
              ref={stageRef}
              className={`viewer-canvas ${zoom>1?'can-pan':''}`}
              onWheel={onWheel}
              onPointerDown={onPointerDown}
              onPointerMove={onPointerMove}
              onPointerUp={onPointerUp}
              onPointerCancel={onPointerUp}
            >
              {isImage
                ? <div className="viewer-image-wrap" style={{width:`${zoom*100}%`,height:`${zoom*100}%`}}>
                    <img src={item?.url} alt="" draggable="false"/>
                  </div>
                : <iframe src={item?.url}/>
              }
            </div>

            <div className="viewer-nav">
              <button disabled={slide===0} onClick={()=>setSlide(x=>x-1)}>Previous</button>
              <span>{item?.name} · {slide+1}/{viewer.items.length}</span>
              <button disabled={slide>=viewer.items.length-1} onClick={()=>setSlide(x=>x+1)}>Next</button>
            </div>
          </div>
        </div>
      )}
    </main>
    <PrintDocument/>
    <style>{`
      .price-list-back-nav{display:flex;align-items:center;padding:10px 34px 0;background:#fff}
      .price-list-back-nav .back-to-dashbook{position:static;min-height:36px;padding:0 12px;border-radius:9px;box-shadow:none;backdrop-filter:none}
      .price-list-back-nav .back-to-dashbook:hover{transform:none;box-shadow:none}
      @media(max-width:1024px){.price-list-back-nav{padding:10px 22px 0}}
      @media(max-width:720px){.price-list-back-nav{padding:10px 16px 0}.price-list-back-nav .back-to-dashbook{min-height:40px}}
      .display-settings-btn{display:flex!important;flex-direction:column;align-items:flex-start!important;justify-content:center!important;min-width:210px;border-radius:12px!important;background:#0b5ba7!important;color:#fff!important;border:0!important;padding:8px 14px!important}
      .display-settings-btn span{font-size:13px;font-weight:800}.display-settings-btn small{margin-top:2px;font-size:10px;font-weight:600;opacity:.85}
      .display-settings-overlay{position:fixed;inset:0;z-index:9999;display:flex;align-items:center;justify-content:center;padding:24px;background:rgba(7,22,37,.55);backdrop-filter:blur(7px)}
      .display-settings-sheet{width:min(760px,94vw);max-height:88vh;overflow:auto;border:1px solid #d8e3ed;border-radius:24px;background:#fff;box-shadow:0 30px 80px rgba(8,31,52,.30)}
      .settings-handle{display:none}.display-settings-head{display:flex;justify-content:space-between;align-items:flex-start;gap:16px;padding:22px 24px 16px;border-bottom:1px solid #e8eef4}
      .settings-kicker{margin-bottom:5px;color:#d92b2f;font-size:10px;font-weight:800;letter-spacing:1.5px}.display-settings-head h3{margin:0;color:#123d68;font-size:24px;line-height:1.1}.display-settings-head p{margin:6px 0 0;color:#6a7b8d;font-size:13px}
      .settings-close{width:38px!important;height:38px!important;min-width:38px!important;padding:0!important;border:0!important;border-radius:12px!important;background:#f0f5f9!important;color:#21425f!important;font-size:24px!important;line-height:1!important}
      .settings-section{padding:18px 24px;border-bottom:1px solid #edf2f6}.settings-section-title{display:flex;justify-content:space-between;align-items:flex-start;gap:12px;margin-bottom:12px}.settings-section-title>div:first-child{display:flex;flex-direction:column;gap:3px}.settings-section-title strong{color:#173d63;font-size:14px}.settings-section-title span{color:#7a8998;font-size:11px}
      .settings-mini-actions{display:flex;gap:7px}.settings-mini-actions button{min-height:30px!important;padding:5px 9px!important;border:1px solid #cbd9e6!important;border-radius:9px!important;background:#fff!important;color:#0b5ba7!important;font-size:11px!important}
      .preset-row{display:flex;gap:8px;flex-wrap:wrap;margin-bottom:12px}.preset-row button{min-height:34px!important;padding:7px 10px!important;border:1px solid #c9d9e8!important;border-radius:10px!important;background:#f8fbff!important;color:#24547e!important;font-size:11px!important;font-weight:700!important}
      .column-choice-grid{display:grid;grid-template-columns:1fr 1fr;gap:10px}.column-choice{display:flex!important;align-items:flex-start!important;gap:10px!important;min-height:66px!important;padding:11px 12px!important;border:1px solid #d8e3ed!important;border-radius:13px!important;background:#fff!important;color:#243d55!important;text-align:left!important}.column-choice.active{border-color:#5e9fd6!important;background:#eef7ff!important;box-shadow:inset 0 0 0 1px #5e9fd6}
      .choice-check{display:flex;align-items:center;justify-content:center;width:22px;height:22px;flex:0 0 22px;margin-top:1px;border:1.5px solid #b7c9da;border-radius:7px;background:#fff;color:#fff;font-size:13px;font-weight:900}.column-choice.active .choice-check{border-color:#0b5ba7;background:#0b5ba7}
      .choice-copy{display:flex;flex-direction:column;gap:3px}.choice-copy strong{color:#173d63;font-size:12px;line-height:1.3}.choice-copy small{color:#7b8997;font-size:10px}
      .currency-segment{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;padding:4px;border-radius:12px;background:#eef3f7}.currency-segment button{min-height:40px!important;border:0!important;border-radius:9px!important;background:transparent!important;color:#637587!important;font-size:12px!important;font-weight:800!important}.currency-segment button.active{background:#fff!important;color:#0b5ba7!important;box-shadow:0 3px 10px rgba(24,54,84,.10)}
      .settings-rate-row{display:grid;grid-template-columns:1fr auto;gap:9px}.settings-rate-row input{min-width:0;height:42px;padding:0 12px;border:1px solid #cbd9e6;border-radius:10px;font-size:14px;font-weight:700;color:#173d63}.settings-rate-row button{min-height:42px!important;border:1px solid #bdd0e2!important;border-radius:10px!important;background:#f8fbff!important;color:#0b5ba7!important;font-weight:800!important}
      .display-settings-footer{position:sticky;bottom:0;padding:14px 24px 18px;background:linear-gradient(180deg,rgba(255,255,255,.90),#fff 35%)}.settings-done{width:100%;min-height:46px!important;border-radius:12px!important;background:#0b5ba7!important;color:#fff!important;font-size:14px!important;font-weight:800!important}
      @media(max-width:720px){
        .toolbar{display:grid!important;grid-template-columns:1fr 1fr!important;gap:8px!important;overflow:visible!important;padding:10px 12px!important}.toolbar>*{width:100%!important;min-width:0!important}.toolbar-search{grid-column:1/-1!important}.toolbar a{display:none!important}
        .display-settings-overlay{align-items:flex-end;padding:0}.display-settings-sheet{width:100%;max-height:88dvh;border:0;border-radius:24px 24px 0 0;box-shadow:0 -20px 60px rgba(8,31,52,.25)}.settings-handle{display:block;width:42px;height:4px;margin:9px auto 0;border-radius:999px;background:#c8d4df}
        .display-settings-head{padding:14px 16px 12px}.display-settings-head h3{font-size:20px}.display-settings-head p{font-size:11px}.settings-section{padding:14px 16px}.column-choice-grid{grid-template-columns:1fr;gap:8px}.column-choice{min-height:58px!important}.preset-row{flex-wrap:nowrap;overflow-x:auto;padding-bottom:2px}.preset-row button{flex:0 0 auto}.display-settings-footer{padding:12px 16px max(14px,env(safe-area-inset-bottom))}
      }
    `}</style>
  </>
}