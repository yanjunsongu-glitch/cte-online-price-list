'use client';
import {useEffect,useState} from 'react';
const cp=x=>JSON.parse(JSON.stringify(x));
const LOCAL_CATALOG_KEY='cteEmergencyCatalogV1';
const LOCAL_IMAGE_DB='cteEmergencyImagesV1';
const LOCAL_IMAGE_STORE='images';
const LOCAL_IMAGE_PREFIX='local-image:';

function readLocalCatalog(){
  if(typeof window==='undefined')return null;
  try{return JSON.parse(localStorage.getItem(LOCAL_CATALOG_KEY)||'null')}catch{return null}
}
function catalogForLocalStorage(v){
  const n=cp(v);
  for(const s of n?.sections||[]){
    for(const r of s.rows||[]){
      if(String(r.image||'').startsWith('blob:'))r.image=LOCAL_IMAGE_PREFIX+r.id;
    }
  }
  return n;
}
function writeLocalCatalog(v){
  if(typeof window==='undefined')return;
  localStorage.setItem(LOCAL_CATALOG_KEY,JSON.stringify(catalogForLocalStorage(v)));
}
function openLocalImageDb(){
  return new Promise((resolve,reject)=>{
    const req=indexedDB.open(LOCAL_IMAGE_DB,1);
    req.onupgradeneeded=()=>{if(!req.result.objectStoreNames.contains(LOCAL_IMAGE_STORE))req.result.createObjectStore(LOCAL_IMAGE_STORE)};
    req.onsuccess=()=>resolve(req.result);
    req.onerror=()=>reject(req.error||new Error('IndexedDB unavailable'));
  });
}
async function putLocalImage(productId,file){
  const db=await openLocalImageDb();
  await new Promise((resolve,reject)=>{
    const tx=db.transaction(LOCAL_IMAGE_STORE,'readwrite');
    tx.objectStore(LOCAL_IMAGE_STORE).put(file,productId);
    tx.oncomplete=resolve;
    tx.onerror=()=>reject(tx.error||new Error('Local image save failed'));
    tx.onabort=()=>reject(tx.error||new Error('Local image save aborted'));
  });
  db.close();
  return URL.createObjectURL(file);
}
async function getLocalImageUrl(productId){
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
async function hydrateLocalCatalog(v){
  const n=cp(v);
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

async function prepareSharedImage(file){
  if(!(file?.type||'').startsWith('image/'))return file;
  return new Promise(resolve=>{
    const src=URL.createObjectURL(file);
    const img=new Image();
    img.onerror=()=>{URL.revokeObjectURL(src);resolve(file)};
    img.onload=()=>{
      const maxSide=2200;
      const scale=Math.min(1,maxSide/Math.max(img.naturalWidth||1,img.naturalHeight||1));
      const w=Math.max(1,Math.round(img.naturalWidth*scale));
      const h=Math.max(1,Math.round(img.naturalHeight*scale));
      const canvas=document.createElement('canvas');
      canvas.width=w;canvas.height=h;
      const ctx=canvas.getContext('2d');
      ctx.drawImage(img,0,0,w,h);
      canvas.toBlob(blob=>{
        URL.revokeObjectURL(src);
        if(!blob){resolve(file);return}
        const base=String(file.name||'image').replace(/\.[^.]+$/,'');
        resolve(new File([blob],base+'.webp',{type:'image/webp',lastModified:Date.now()}));
      },'image/webp',.9);
    };
    img.src=src;
  });
}

async function sharedUploadRequest(file,{productId,kind}){
  const prepared=kind==='image'||kind==='logo'?await prepareSharedImage(file):file;

  // Use chunked Neon upload for files above 4 MB so Vercel request-body limits do not block large PDFs.
  if(prepared.size>4*1024*1024){
    const uploadId=crypto.randomUUID();
    const chunkSize=700*1024;
    const total=Math.ceil(prepared.size/chunkSize);
    let last=null;

    for(let index=0;index<total;index++){
      const slice=prepared.slice(index*chunkSize,Math.min(prepared.size,(index+1)*chunkSize),prepared.type);
      const fd=new FormData();
      fd.append('file',slice,'chunk-'+index);
      fd.append('uploadId',uploadId);
      fd.append('index',String(index));
      fd.append('total',String(total));
      fd.append('fileName',prepared.name||file.name);
      fd.append('contentType',prepared.type||file.type||'application/octet-stream');
      fd.append('totalSize',String(prepared.size));
      const r=await fetch('/api/admin/upload?chunked=1',{method:'POST',body:fd});
      const j=await r.json().catch(()=>({}));
      if(!r.ok)throw new Error(j.error||('Chunk '+(index+1)+' upload failed'));
      last=j;
    }
    return last;
  }

  const fd=new FormData();
  fd.append('file',prepared,prepared.name||file.name);
  fd.append('productId',productId||'file');
  fd.append('kind',kind||'asset');
  fd.append('fileName',prepared.name||file.name);
  const r=await fetch('/api/admin/upload',{method:'POST',body:fd});
  const j=await r.json().catch(()=>({}));
  if(!r.ok)throw new Error(j.error||'Shared upload failed');
  return j;
}


export default function Admin(){
  const [d,setD]=useState(null);
  const [msg,setMsg]=useState('');
  const [shares,setShares]=useState([]);
  const [sharesOpen,setSharesOpen]=useState(false);

  async function load(){
    const r=await fetch('/api/admin/catalog',{cache:'no-store'});
    if(r.status===401||r.status===403){
      window.location.replace('/login?next=/admin');
      return;
    }
    if(r.ok){
      const source=await r.json();
      source.labels=source.labels||{};
      source.company=source.company||{};
      setD(source);
      if(typeof window!=='undefined')localStorage.removeItem(LOCAL_CATALOG_KEY);
      setMsg('');
      loadShares();
    }
  }

  async function loadShares(){
    const r=await fetch('/api/admin/shares',{cache:'no-store'});
    if(r.ok){
      const j=await r.json();
      setShares(j.items||[]);
    }
  }

  async function toggleShare(token,active){
    setMsg(active?'Enabling customer link…':'Disabling customer link…');
    const r=await fetch('/api/admin/shares',{
      method:'PATCH',
      headers:{'content-type':'application/json'},
      body:JSON.stringify({token,active})
    });
    if(r.ok){
      setMsg(active?'Customer link enabled.':'Customer link disabled.');
      loadShares();
    }else setMsg('Could not update customer link.');
  }

  async function copyCustomerLink(token){
    const url=window.location.origin+'/share/'+token;
    try{
      await navigator.clipboard.writeText(url);
      setMsg('Customer link copied.');
    }catch{
      setMsg(url);
    }
  }
  useEffect(()=>{load()},[]);


  function patch(si,ri,k,v){
    setD(x=>{const n=cp(x);n.sections[si].rows[ri][k]=v;return n});
  }

  function patchSection(si,k,v){
    setD(x=>{const n=cp(x);n.sections[si][k]=v;return n});
  }

  function patchColumn(si,ci,k,v){
    setD(x=>{
      const n=cp(x);
      n.sections[si].columns=n.sections[si].columns||[];
      n.sections[si].columns[ci]={...n.sections[si].columns[ci],[k]:v};
      return n;
    });
  }

  function blankRow(section){
    const row={
      id:'manual-'+crypto.randomUUID(),
      spec:'New Product',
      image:'',
      remarks:'',
      datasheets:[],
      visible:false,
      manual:true,
      createdAt:new Date().toISOString()
    };
    for(const col of section?.columns||[])row[col.key]='';
    return row;
  }

  function addProduct(si){
    setD(x=>{
      const n=cp(x);
      n.sections[si].rows=n.sections[si].rows||[];
      n.sections[si].rows.push(blankRow(n.sections[si]));
      return n;
    });
    setMsg('New product added. Fill the details, then click Save & Publish.');
  }

  function duplicateProduct(si,ri){
    setD(x=>{
      const n=cp(x);
      const source=n.sections[si].rows[ri];
      const copy={...cp(source),id:'manual-'+crypto.randomUUID(),spec:(source.spec||'Product')+' Copy',manual:true,createdAt:new Date().toISOString()};
      n.sections[si].rows.splice(ri+1,0,copy);
      return n;
    });
    setMsg('Product duplicated. Edit it, then click Save & Publish.');
  }

  function moveProduct(si,ri,direction){
    setD(x=>{
      const n=cp(x);
      const rows=n.sections[si].rows||[];
      const to=ri+direction;
      if(to<0||to>=rows.length)return n;
      [rows[ri],rows[to]]=[rows[to],rows[ri]];
      return n;
    });
  }

  function deleteProduct(si,ri){
    const row=d?.sections?.[si]?.rows?.[ri];
    if(!row)return;
    if(!window.confirm('Delete "'+(row.spec||'this product')+'"? This takes effect after Save & Publish.'))return;
    setD(x=>{
      const n=cp(x);
      n.sections[si].rows.splice(ri,1);
      return n;
    });
    setMsg('Product removed. Click Save & Publish to confirm the change.');
  }

  function addSection(){
    const columns=[
      {key:'retail',label:'Suggested Retail Price',type:'price'},
      {key:'installer',label:'Installer Price',type:'price'},
      {key:'wholesale',label:'Wholesale Price',type:'price'},
      {key:'repeatDiscount',label:'Repeat Order Dis',type:'discount'},
      {key:'specialDiscount',label:'Special Discount',type:'discount'}
    ];
    setD(x=>{
      const n=cp(x);
      n.sections=n.sections||[];
      n.sections.push({
        id:'manual-section-'+crypto.randomUUID(),
        name:'New Section',
        manual:true,
        columns,
        rows:[blankRow({columns})]
      });
      return n;
    });
    setMsg('New section added. Rename it and edit the first product, then Save & Publish.');
  }

  function deleteSection(si){
    const section=d?.sections?.[si];
    if(!section)return;
    if(!window.confirm('Delete section "'+(section.name||'New Section')+'" and all products inside it?'))return;
    setD(x=>{
      const n=cp(x);
      n.sections.splice(si,1);
      return n;
    });
    setMsg('Section removed. Click Save & Publish to confirm the change.');
  }

  async function upload(si,ri,kind,file){
    if(!file)return null;
    if(file.size>15*1024*1024){
      setMsg(file.name+' is larger than 15MB.');
      return null;
    }
    const isPdf=file.type==='application/pdf'||/\.pdf$/i.test(file.name||'');
    const isImage=(file.type||'').startsWith('image/');
    if(kind==='datasheet'&&!isPdf&&!isImage){
      setMsg(file.name+' must be a PDF or image.');
      return null;
    }
    if((kind==='image'||kind==='logo')&&!isImage){
      setMsg(file.name+' must be an image.');
      return null;
    }

    const row=d.sections[si]?.rows[ri];
    const productId=row?.id||'file';
    setMsg('Uploading '+file.name+' to shared storage…');

    try{
      const result=await sharedUploadRequest(file,{productId,kind});
      setD(x=>{
        const n=cp(x),z=n.sections[si].rows[ri];
        if(kind==='image')z.image=result.url;
        else z.datasheets=[...(z.datasheets||[]),result];
        return n;
      });
      setMsg(result.backend==='vercel-blob'
        ?'Uploaded to Vercel Blob. Everyone can view it. Click Save & Publish.'
        :'Uploaded to shared Neon storage. Everyone can view it. Click Save & Publish.');
      return result;
    }catch(e){
      console.error(e);
      if(kind==='image'){
        try{
          const url=await putLocalImage(productId,file);
          setD(x=>{
            const n=cp(x),z=n.sections[si].rows[ri];
            z.image=url;
            writeLocalCatalog(n);
            return n;
          });
          setMsg('Shared cloud upload failed. Photo saved only on this computer as last-resort fallback.');
          return {url,name:file.name,type:'image',localOnly:true};
        }catch(localError){
          console.error('Emergency local image save failed',localError);
        }
      }
      setMsg('Upload failed: '+(e?.message||file.name));
      return null;
    }
  }
  async function uploadDatasheets(si,ri,files){
    const list=Array.from(files||[]);
    if(!list.length)return;
    let ok=0,failed=0;
    const errors=[];
    setMsg('Uploading '+list.length+' datasheet files…');
    for(const file of list){
      try{
        const result=await upload(si,ri,'datasheet',file);
        if(result) ok++;
        else {failed++;errors.push(file.name);}
      }catch(e){
        failed++;
        errors.push(file.name+': '+(e?.message||'failed'));
      }
    }
    setMsg((ok?ok+' uploaded':'No files uploaded')+
      (failed?' · '+failed+' failed'+(errors.length?' ('+errors.join('; ')+')':''):'')+
      '. Click Save & Publish.');
  }

  async function uploadLogo(file){
    if(!file)return;
    if(file.size>15*1024*1024){setMsg('Logo is larger than 15MB.');return}
    if(!(file.type||'').startsWith('image/')){setMsg('Logo must be an image.');return}
    setMsg('Uploading company logo to shared storage…');
    try{
      const result=await sharedUploadRequest(file,{productId:'company',kind:'logo'});
      setD(x=>({...x,company:{...(x.company||{}),logo:result.url}}));
      setMsg(result.backend==='neon-fallback'?'Logo uploaded to shared Neon fallback. Click Save & Publish.':'Logo uploaded to Vercel Blob. Click Save & Publish.');
    }catch(e){
      console.error(e);
      setMsg('Logo upload failed: '+(e?.message||'Unknown error'));
    }
  }
  async function save(){
    setMsg('Saving…');
    const r=await fetch('/api/admin/catalog',{method:'PUT',headers:{'content-type':'application/json'},body:JSON.stringify(d)});
    if(r.ok){
      if(typeof window!=='undefined')localStorage.removeItem(LOCAL_CATALOG_KEY);
      setMsg('Published successfully.');
      return;
    }
    const j=await r.json().catch(()=>({}));
    if(j.storageUnavailable||r.status===503){
      writeLocalCatalog(d);
      setMsg('Shared database save is temporarily unavailable. Changes were saved locally on this computer only.');
      return;
    }
    setMsg('Save failed: '+(j.error||r.status));
  }

  if(!d)return <main className="admin-shell"><a className="system-back-link" href="/system">← CTE Online System</a><div className="login-card"><img className="admin-brand-logo" src="/icon.svg" alt="CTE"/><h1>Loading Price List Admin…</h1><p>Checking your CTE Account permissions.</p></div></main>;

  return <main className="admin-shell">
    <div className="admin-top">
      <div className="admin-title-brand"><img className="admin-brand-logo" src="/icon.svg" alt="CTE"/><div><h1>CTE Price List Admin</h1><p>Add products manually, edit prices, photos, datasheets, headings and visibility.</p></div></div>
      <div><button onClick={save}>Save & Publish</button><a href="/" target="_blank">Customer View</a></div>
    </div>
    <p className="status">{msg}</p>

    <div className="settings settings-wide">
      <label>Title<input value={d.title||''} onChange={e=>setD({...d,title:e.target.value})}/></label>
      <label>Validity<input value={d.validity||''} onChange={e=>setD({...d,validity:e.target.value})}/></label>
      <label>Exchange Rate 1 Label<input value={d.rateLabel1||'CNY / MMK'} onChange={e=>setD({...d,rateLabel1:e.target.value})}/></label>
      <label>Exchange Rate 1<input value={d.rate||''} onChange={e=>setD({...d,rate:e.target.value})}/></label>
      <label>Exchange Rate 2 Label<input value={d.rateLabel2||'USD / MMK'} onChange={e=>setD({...d,rateLabel2:e.target.value})}/></label>
      <label>Exchange Rate 2<input value={d.rate2||''} onChange={e=>setD({...d,rate2:e.target.value})}/></label>
      <label>Top Note<input value={d.note||''} onChange={e=>setD({...d,note:e.target.value})}/></label>
      <label>Company Name<input value={d.company?.name||''} onChange={e=>setD({...d,company:{...d.company,name:e.target.value}})}/></label>
      <label>Company Address<input value={d.company?.address||''} onChange={e=>setD({...d,company:{...d.company,address:e.target.value}})}/></label>
      <label>Company Tel<input value={d.company?.tel||''} onChange={e=>setD({...d,company:{...d.company,tel:e.target.value}})}/></label>
      <label className="company-logo-setting">Company Logo
        {d.company?.logo && <img src={d.company.logo} alt="CTE Logo" className="admin-company-logo"/>}
        <input type="file" accept="image/*" onChange={e=>uploadLogo(e.target.files?.[0])}/>
      </label>
    </div>

    <div className={'share-admin-panel share-admin-collapsible'+(sharesOpen?' is-open':'')}>
      <div className="share-admin-head share-admin-collapse-head">
        <div>
          <span>CUSTOMER SHARING</span>
          <div className="share-admin-title-row">
            <h2>Customer Links</h2>
            <b className="share-count-pill">{shares.length}</b>
          </div>
          <p>
            {shares.length===0
              ?'No customer links created yet.'
              :shares.filter(x=>x.status==='active').length+' active · '+shares.filter(x=>x.status!=='active').length+' inactive / expired'}
          </p>
        </div>
        <div className="share-admin-head-actions">
          {sharesOpen&&<button className="share-refresh-btn" onClick={loadShares}>Refresh</button>}
          <button className="share-toggle-btn" onClick={()=>setSharesOpen(v=>!v)} aria-expanded={sharesOpen}>
            {sharesOpen?'Hide Links':'Show Links'}
            <span className="share-toggle-chevron">{sharesOpen?'▲':'▼'}</span>
          </button>
        </div>
      </div>
      {sharesOpen&&(
        shares.length===0
          ?<div className="share-admin-empty">No customer links created yet.</div>
          :<div className="share-admin-list">
            {shares.map(x=><div className="share-admin-item" key={x.token}>
              <div className="share-admin-main">
                <strong>{x.customerName||'Unnamed customer'}</strong>
                <span>{x.productCount} product(s) · {x.columnCount} column(s) · {x.currencyDisplay==='both'?'CNY + MMK':String(x.currencyDisplay||'cny').toUpperCase()}</span>
                <small>Created by <b>{x.createdBy||'Unknown'}</b> · {new Date(x.createdAt).toLocaleString()} {x.expiresAt?'· Expires '+new Date(x.expiresAt).toLocaleString():'· No expiry'}</small>
              </div>
              <div className="share-admin-status">
                <b className={'share-status-'+x.status}>{x.status}</b>
              </div>
              <div className="share-admin-actions">
                <button onClick={()=>copyCustomerLink(x.token)}>Copy Link</button>
                <a href={'/share/'+x.token} target="_blank" rel="noreferrer">Open</a>
                {x.active
                  ?<button className="danger" onClick={()=>toggleShare(x.token,false)}>Disable</button>
                  :<button className="success" onClick={()=>toggleShare(x.token,true)}>Enable</button>}
              </div>
            </div>)}
          </div>
      )}
    </div>

    <div className="heading-editor">
      <h2>Table Headings</h2>
      <div className="heading-grid">
        <label>No. heading<input value={d.labels?.no||'No.'} onChange={e=>setD({...d,labels:{...d.labels,no:e.target.value}})}/></label>
        <label>Product heading<input value={d.labels?.product||'Product Specification'} onChange={e=>setD({...d,labels:{...d.labels,product:e.target.value}})}/></label>
        <label>Preview heading<input value={d.labels?.preview||'Preview'} onChange={e=>setD({...d,labels:{...d.labels,preview:e.target.value}})}/></label>
        <label>Remarks heading<input value={d.labels?.remarks||'Remarks'} onChange={e=>setD({...d,labels:{...d.labels,remarks:e.target.value}})}/></label>
      </div>
    </div>

    {d.sections.map((s,si)=><section className="admin-section" key={s.id||si}>
      <div className="section-editor">
        <div className="section-admin-head">
          <label>Section Title
            <div className="section-title-row">
              <input className="section-name" value={s.name} onChange={e=>patchSection(si,'name',e.target.value)}/>
              <span className="section-count-badge">{(s.rows||[]).length} products</span>
            </div>
          </label>
          <div className="section-actions">
            <button type="button" className="admin-add-btn" onClick={()=>addProduct(si)}>+ Add Product</button>
            {s.manual&&<button type="button" className="admin-danger-btn" onClick={()=>deleteSection(si)}>Delete Section</button>}
          </div>
        </div>
        <div className="heading-grid section-headings">
          {(s.columns||[]).map((col,ci)=><label key={col.key}>Column {ci+1} heading<input value={col.label||''} onChange={e=>patchColumn(si,ci,'label',e.target.value)}/></label>)}
        </div>
      </div>

      {s.rows.map((r,ri)=><div className="product-card product-editor-card" key={r.id}>
        <div className="product-editor-head">
          <div className="product-editor-index">{String(ri+1).padStart(2,'0')}</div>
          <div className="product-editor-title">
            <span className="product-editor-eyebrow">Product</span>
            <strong>{r.spec||'Untitled product'}</strong>
          </div>
          <div className={r.visible!==false?'product-status-pill is-live':'product-status-pill is-hidden'}>
            {r.visible!==false?'Visible':'Hidden'}
          </div>
        </div>

        <div className="product-editor-body">
          <aside className="media product-media-panel">
            <div className="editor-panel-label">Product Media</div>
            <div className="product-media-frame">
              {r.image?<img src={r.image} alt={r.spec||''}/>:<div className="product-media-empty">No photo yet</div>}
            </div>
            <label className="soft-upload">Product Photo<input type="file" accept="image/*" onChange={e=>upload(si,ri,'image',e.target.files?.[0])}/></label>
            <label className="soft-upload">Datasheet / PDF
              <input type="file" multiple accept="application/pdf,image/*,.pdf" onChange={e=>uploadDatasheets(si,ri,e.target.files)}/>
              <span className="upload-help">Images stay high-resolution. Large PDFs upload in chunks.</span>
            </label>
            {(r.datasheets||[]).map((x,di)=><div className="file" key={x.url}><a href={x.url} target="_blank" rel="noreferrer">{x.type==='pdf'?'PDF · ':x.type==='image'?'Image · ':''}{x.name}</a><button onClick={()=>{const n=cp(d);n.sections[si].rows[ri].datasheets.splice(di,1);setD(n)}}>Remove</button></div>)}
          </aside>

          <div className="fields product-editor-fields">
            <div className="editor-block">
              <div className="editor-block-head">
                <div><span className="editor-block-kicker">Basic information</span><h4>Product details</h4></div>
              </div>
              <label className="editor-main-field">Product Specification<input value={r.spec} onChange={e=>patch(si,ri,'spec',e.target.value)} placeholder="e.g. CTE LFP5000B"/></label>
            </div>

            <div className="editor-block">
              <div className="editor-block-head">
                <div><span className="editor-block-kicker">Commercial</span><h4>Pricing & discounts</h4></div>
              </div>
              <div className="dynamic-value-grid pricing-editor-grid">
                {(s.columns||[]).map(col=><label className="price-editor-field" key={col.key}><span>{col.label}</span><input value={r[col.key]??''} onChange={e=>patch(si,ri,col.key,e.target.value)} placeholder={col.type==='price'?'0.00':'—'}/></label>)}
              </div>
            </div>

            <div className="editor-block">
              <div className="editor-block-head">
                <div><span className="editor-block-kicker">Customer information</span><h4>Remarks</h4></div>
              </div>
              <label className="remarks-editor"><textarea value={r.remarks} onChange={e=>patch(si,ri,'remarks',e.target.value)} placeholder="Warranty, specifications, package details or other notes…"/></label>
            </div>

            <div className="visibility-editor">
              <div>
                <strong>Customer visibility</strong>
                <span>{r.visible!==false?'This product is shown in Customer View.':'This product is hidden from customers.'}</span>
              </div>
              <label className="visibility-switch">
                <input type="checkbox" checked={r.visible!==false} onChange={e=>patch(si,ri,'visible',e.target.checked)}/>
                <span>{r.visible!==false?'Published':'Hidden'}</span>
              </label>
            </div>

            <div className="product-admin-actions polished-actions">
              <button type="button" onClick={()=>duplicateProduct(si,ri)}>Duplicate</button>
              <button type="button" onClick={()=>moveProduct(si,ri,-1)} disabled={ri===0}>↑ Move Up</button>
              <button type="button" onClick={()=>moveProduct(si,ri,1)} disabled={ri===s.rows.length-1}>↓ Move Down</button>
              <button type="button" className="admin-danger-btn" onClick={()=>deleteProduct(si,ri)}>Delete</button>
            </div>
          </div>
        </div>
      </div>)}
    </section>)}

    <div className="catalog-admin-footer">
      <button type="button" className="admin-add-section-btn" onClick={addSection}>+ Add New Section</button>
      <span>New products and sections are stored in the shared catalog after Save & Publish.</span>
    </div>
  </main>
}