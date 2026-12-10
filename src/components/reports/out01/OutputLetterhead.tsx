'use client';
import React from 'react';
export const OUTPUT_CSS = `
.out01-paper {color:#152827; background:#fff; font-family: 'Noto Sans Bengali','Kalpurush','SolaimanLipi','Nirmala UI','Noto Sans',Arial,sans-serif; line-height:1.55; overflow-wrap:anywhere;}
.out01-brand {display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:12px;align-items:stretch;margin-bottom:14px;break-inside:avoid;}
.out01-brand-left {display:flex;align-items:center;justify-content:center;background:#121212;color:white;padding:5px;min-height:62px;text-align:center;font-weight:800;}
.out01-brand-left img {display:block;max-width:100%;max-height:74px;object-fit:contain;}
.out01-brand-right {background:#327d90;color:white;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;padding:10px;font-size:12px;font-weight:700;line-height:1.45;}
.out01-brand-right small {font-size:10px;font-weight:400;color:#fff3cb;}
.out01-title {color:#24667b;font-weight:700;font-size:16px;margin:12px 0 6px;break-after:avoid;}
.out01-byline {font-size:12px;margin:8px 0;}
.out01-table-wrap {overflow-x:auto;margin:8px 0 16px;}
.out01-table {width:100%;table-layout:fixed;border-collapse:collapse;font-size:12px;line-height:1.45;color:#152827;background:#fff;}
.out01-table th,.out01-table td {border:1px solid #9ba9ac;padding:7px;text-align:left;vertical-align:top;overflow-wrap:anywhere;}
.out01-table th {background:#eaf1f2;color:#183f47;font-weight:700;}
.out01-table p {margin:0 0 5px;}
.out01-foot {background:#0b5c53;color:white;text-align:center;padding:7px 10px;font-size:10px;margin-top:20px;break-inside:avoid;}
.out01-narrative {font-size:13px;line-height:1.65;}
.out01-narrative p {margin:6px 0;white-space:pre-wrap;}
.out01-narrative h3 {font-size:14px;font-weight:700;color:#24667b;break-after:avoid;margin:12px 0 5px;}
.out01-blocked-print {display:none;}
@media screen {.out01-screen-hidden {display:none;}}
@media print {
 @page out01 {size:A4 portrait;margin:15mm 10mm 15mm; @top-center {content:"FUNCTIONAL NUTRITION  •  DIET THERAPY";font-family:Arial,sans-serif;font-size:8pt;color:#327d90;} @bottom-center {content:"Personalized nutrition care  •  " counter(page) " / " counter(pages);font-family:Arial,sans-serif;font-size:8pt;color:#0b5c53;} }
 .out01-paper {page:out01;background:white!important;color:#111!important;box-shadow:none!important;border:none!important;padding:0!important;margin:0!important;max-width:none!important;print-color-adjust:exact;-webkit-print-color-adjust:exact;}
 .out01-paper .out01-table-wrap {overflow:visible!important;}
 .out01-paper .out01-table {font-size:9.5pt;}
 .out01-paper .out01-table th,.out01-paper .out01-table td {padding:5px;}
 .out01-paper thead {display:table-header-group;}
 .out01-paper tr {break-inside:auto!important;page-break-inside:auto!important;}
 .out01-paper .avoid-break {break-inside:auto!important;page-break-inside:auto!important;}
 .out01-paper h1,.out01-paper h2,.out01-paper h3 {break-after:avoid;}
 .out01-paper p {orphans:2;widows:2;}
 .out01-paper .out01-narrative {font-size:10.5pt;}
 .out01-paper .out01-blocked-content {display:none!important;}
 .out01-unreleased > :not(.out01-blocked-print):not(.out01-letterhead) {display:none!important;}
 .out01-unreleased .out01-letterhead .out01-byline {display:none!important;}
 .out01-paper .out01-blocked-print {display:block!important;color:#111!important;border:2px solid #a00000;padding:12px;}
 .out01-paper .out01-screen-hidden {display:table-row!important;}
 .out01-paper [data-testid="final-prescription-package-summary"] {font-size:9pt;overflow-wrap:anywhere;}
}
`;
export function OutputStyles(){return <style>{OUTPUT_CSS}</style>}
export function OutputLetterhead({clinicName='SHUDDHO Nutrition Care', logo=true, clinician, qualification, bn, title, contact}: {clinicName?:string;logo?:boolean;clinician?:string;qualification?:string;bn:boolean;title:string;contact?:string}){
 return <div className="out01-letterhead"><OutputStyles/><div className="out01-brand"><div className="out01-brand-left">{logo ? <img src={`${process.env.NEXT_PUBLIC_BASE_PATH ?? ''}/branding/shuddho-letterhead.jpg`} alt="SHUDDHO Nutrition Care"/> : clinicName}</div><div className="out01-brand-right">FUNCTIONAL NUTRITION • DIET THERAPY<small>Personalized • Evidence-informed • Practical</small></div></div>{clinician && <div className="out01-byline"><strong>{clinician}</strong>{qualification && <div>{qualification}</div>}</div>}{contact && <div className="out01-byline">{contact}</div>}<h1 className="out01-title">{title}</h1>{logo && <p style={{textAlign:'center',color:'#24667b',margin:'6px 0'}}>{bn?'সঠিক আহারই সুস্থতার প্রথম সহায়।':'The right food is the first support for well-being.'}</p>}</div>
}
export function OutputFooter({clinicName,contact}:{clinicName:string;contact?:string}){return <div className="out01-foot">{[clinicName,contact].filter(Boolean).join(' • ')}</div>}
