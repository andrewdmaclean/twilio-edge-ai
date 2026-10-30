// Local stand-in for Sync Documents (current state) and Streams (recent moves).
const { previews } = require('../assets/ui/state');
function createMockSync({now=Date.now,maxRooms=100,ttl=3600000}={}) {
  const rooms=new Map();
  function room(id) {
    if(typeof id!=='string'||!/^[a-zA-Z0-9-]{1,64}$/.test(id))throw new Error('Invalid preview room. Use 1–64 letters, numbers or hyphens.');
    const time=now();
    for(const [key,r] of rooms)if(!r.listeners.size&&time-r.updated>ttl)rooms.delete(key);
    if(!rooms.has(id)) {
      if(rooms.size>=maxRooms)throw new Error('Too many preview rooms.');
      rooms.set(id,{states:structuredClone(previews),activity:[],revision:0,updated:time,listeners:new Set()});
    }
    const r=rooms.get(id);r.updated=time;return r;
  }
  function subscribe(id, listener) {
    const r=room(id);
    // Synchronous bootstrap before subscribing: no updates can interleave on this JS thread.
    listener({type:'bootstrap',revision:r.revision,events:[
      ...Object.values(r.states).map(state=>({type:'snapshot',state:structuredClone(state),revision:r.revision})),
      ...r.activity.map(entry=>structuredClone(entry))
    ]});
    r.listeners.add(listener);
    return ()=>r.listeners.delete(listener);
  }
  function publish(id, {state,activity}) {
    const r=room(id);r.revision++;r.updated=now();
    const events=[];
    if(state){r.states[state.game]=structuredClone(state);events.push({type:'snapshot',state:structuredClone(state),revision:r.revision});}
    if(activity) {
      const entry={type:'activity',...structuredClone(activity),revision:r.revision};
      r.activity.push(entry);r.activity=r.activity.slice(-16);events.push(entry);
    }
    for(const event of events)for(const listener of r.listeners){try{listener(structuredClone(event));}catch{r.listeners.delete(listener);}}
    return r.revision;
  }
  return {room,subscribe,publish};
}
module.exports={createMockSync};
