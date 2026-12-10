import {validWeights} from '../Services/adminQualificationValidation';
import {useState} from 'react';
import {defaults} from '../Services/adminQualificationDemo';
export default function useAdminQualification(){const key='gtm-admin-qualification-preview';const [settings,setSettings]=useState(()=>{try{return {...defaults,...JSON.parse(localStorage.getItem(key)||'{}')}}catch{return defaults}});const [notice,setNotice]=useState('');function save(next){if(!validWeights(next)){setNotice('Each role must have five valid weights totaling 100%.');return;}try{localStorage.setItem(key,JSON.stringify(next));setSettings(next);setNotice('Preview settings saved on this browser.');}catch{setNotice('Unable to save settings.');}}return {settings,save,notice};}
