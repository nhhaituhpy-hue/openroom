import {lang,t} from './i18n';

export interface Clock {
  elapsed: number;
  round: number;
  since: number | null;
  pause: {at: number; until: number | null} | null;
  now: number;
}
const el = (id: string) => document.getElementById(id)!;
const btn = (id: string) => el(id) as HTMLButtonElement;
const pad = (value: number) => String(value).padStart(2, '0');
export const duration = (ms: number) => `${pad(Math.floor(ms/3600000))}:${pad(Math.floor(ms/60000)%60)}:${pad(Math.floor(ms/1000)%60)}`;
export const dateText = (ts: number) => new Date(ts).toLocaleString(lang()==='vi'?'vi-VN':'en-US', {
  weekday:'short', day:'numeric', month:'short', year:'numeric', hour:'2-digit', minute:'2-digit', timeZoneName:'short',
});
const input = () => el('break-until') as HTMLInputElement;
const dialog = () => el('break-dialog') as HTMLDialogElement;
type Command = (action:'pause'|'resume', until:number|null) => Promise<{error?:string;clock?:Clock}>;

export class Intermission {
  private state?: Clock;
  private offset = 0;
  private timer?: number;
  private host = false;
  private busy = false;
  private generation = 0;
  get paused() { return !!this.state?.pause; }

  constructor(private command: Command) {
    btn('break-open').onclick = () => { this.choose('15'); dialog().showModal(); };
    btn('break-cancel').onclick = btn('break-x').onclick = () => dialog().close();
    document.querySelectorAll<HTMLButtonElement>('[data-minutes]').forEach(b => b.onclick=()=>this.choose(b.dataset.minutes!));
    input().oninput = () => this.choose('custom');
    btn('break-confirm').onclick = () => void this.submit('pause');
    btn('break-resume').onclick = () => void this.submit('resume');
    document.addEventListener('openroom:lang',()=>this.draw());
    document.addEventListener('visibilitychange',()=>this.schedule());
  }

  private choose(value:string) {
    const d = new Date(Date.now()+this.offset);
    if (value==='tomorrow') { d.setDate(d.getDate()+1); d.setHours(8,0,0,0); }
    else if (Number(value)) d.setMinutes(d.getMinutes()+Number(value));
    if (value!=='custom') input().value = value==='manual' ? '' :
      `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
    document.querySelectorAll<HTMLButtonElement>('[data-minutes]').forEach(b=>b.setAttribute('aria-pressed',String(value===b.dataset.minutes)));
    const at=new Date(input().value).getTime();
    el('break-preview').textContent=Number.isFinite(at)?dateText(at):'';
    el('break-validation').textContent='';
    input().setAttribute('aria-invalid','false'); input().removeAttribute('aria-describedby');
  }

  private async submit(action:'pause'|'resume') {
    if (this.busy || !this.host) return;
    const generation = this.generation;
    const until=action==='resume'||document.querySelector('[data-minutes="manual"][aria-pressed=true]') ? null : new Date(input().value).getTime();
    const feedback=el(action==='pause'?'break-validation':'break-error');
    if (until!==null && !(until>Date.now()+this.offset)) {
      feedback.textContent=t('break.invalid'); input().setAttribute('aria-invalid','true');
      input().setAttribute('aria-describedby','break-validation'); input().focus(); return;
    }
    this.lock(true); feedback.textContent=t('break.busy');
    try {
      const result=await this.command(action,until);
      if (this.generation!==generation) return;
      feedback.textContent=result.clock?'':t(result.error==='forbidden'?'break.forbidden':'break.error');
    } catch { if (generation===this.generation) feedback.textContent=t('break.error'); }
    finally { if (this.generation===generation) this.lock(false); }
  }

  private lock(busy:boolean) {
    this.busy=busy;
    for (const b of document.querySelectorAll<HTMLButtonElement>('#break-dialog button,#break-resume')) b.disabled=busy;
    input().disabled=busy;
  }

  update(state:Clock|undefined, host:boolean) {
    this.generation++; this.lock(false); this.state=state; this.host=host;
    this.offset=state?state.now-Date.now():0;
    if (dialog().open) dialog().close();
    el('break-error').textContent='';
    el('meeting-body').classList.toggle('resting',this.paused);
    el('break-view').hidden=!this.paused;
    el('break-resume').hidden=!host;
    el('break-open').classList.toggle('hidden',!host||this.paused||!state);
    this.schedule();
  }

  offline() {
    if(this.state) this.state={...this.state,since:null};
    clearInterval(this.timer);
    el('elapsed').classList.remove('live-clock');
    el('break-open').classList.add('hidden');
    btn('break-resume').disabled=true;
  }

  private schedule() {
    clearInterval(this.timer); this.draw();
    if (this.state && !document.hidden && (this.state.since!==null || this.state.pause?.until))
      this.timer=window.setInterval(()=>this.draw(),this.paused?15000:1000);
  }

  private draw() {
    const c=this.state;
    if (!c) return;
    const now=Date.now()+this.offset;
    const time=duration(c.elapsed+(c.since===null?0:Math.max(0,now-c.now)));
    el('elapsed').textContent=time;
    el('elapsed').classList.toggle('live-clock',c.since!==null);
    if (!c.pause) return;
    const until=c.pause.until;
    el('break-title').textContent=t(until && now<until?'break.return':until||!this.host?'break.ready':'break.manual');
    el('return-at').textContent=until?dateText(until):'';
    el('break-summary').textContent=t('break.round',{n:String(c.round)})+' · '+time;
    el('break-guidance').textContent=t(this.host?'break.host':'break.guest');
  }
}
