import {useState} from 'react';
import {readStore,writeStore,storageKey} from '../Services/serviceQualificationStore';
export default function useServiceQualificationStore(user){
 const key=storageKey(user); const [store,setStore]=useState(()=>readStore(key)); const [error,setError]=useState('');
 function commit(next){try{writeStore(key,next);setStore(next);setError('');return true;}catch{setError('Unable to save on this browser. Check storage and retry.');return false;}}
 return {store,commit,error};
}
