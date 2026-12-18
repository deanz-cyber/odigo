import { Avatar, Icon } from './visuals';
import { label, type Person, type Message, type Snapshot } from './model';
import './desktop.css';

export const desktop = location.pathname === '/web/' && new URLSearchParams(location.search).get('desktop') === '1';
if (desktop) document.documentElement.classList.add('desktop');

export function Light({status}: {status:string}) {
    const tone = status === 'Dostupan' ? 'green' : status === 'Van mreže' ? 'gray' :
        status === 'Ne uznemiravaj' ? 'red' : 'gold';
    return <i className={'lamp ' + tone} title={label(status)} />;
}

export function Activity({chats, recent, snapshot, self, talk, inbox}: {
    chats: Person[]; recent: Person[]; snapshot: Snapshot; self: string;
    talk: (person: Person) => void; inbox: () => void;
}) {
    const latest = new Map<string, Message>();
    for (const m of snapshot.messages) latest.set(m.from === self ? m.to : m.from, m);
    function row(p: Person, chat: boolean) {
        const m = latest.get(p.id);
        const unread = chat && snapshot.unread.find(u => u.peer === p.id)?.count;
        const date = m && new Date(m.at);
        const time = date && Number.isFinite(date.getTime()) && (date.toDateString() === new Date().toDateString()
            ? date.toLocaleTimeString([], {hour:'2-digit', minute:'2-digit',hour12:false})
            : date.toLocaleDateString([], {month:'short',day:'numeric'}));
        return <button className="activity-row" key={p.id} onClick={() => talk(p)}>
            <span><Avatar person={p} size={29}/><Light status={p.status}/></span>
            <span><strong>{p.name}{p.demo && ' · Demo'}</strong><small>{chat && m ? m.text : label(p.status)}</small></span>
            <span><time>{time}</time>{!!unread && <b>{unread}</b>}</span>
        </button>;
    }
    return <aside className="activity">
        <section><button className="activity-title" onClick={inbox}><Icon name="chat" size={18}/>Active Chats ({chats.length})</button>
            <div>{chats.map(p => row(p,true))}{!chats.length && <p>Choose someone on the radar to start a chat.</p>}</div></section>
        <section><h2 className="activity-title"><Icon name="contact" size={18}/>Recent Contacts ({recent.length})</h2>
            <div>{recent.map(p => row(p,false))}{!recent.length && <p>Contacts will appear here as you meet people.</p>}</div></section>
    </aside>;
}
