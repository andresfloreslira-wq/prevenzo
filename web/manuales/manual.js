(function(){
  var store={get:function(k){try{return localStorage.getItem(k)}catch(e){return null}},set:function(k,v){try{localStorage.setItem(k,v)}catch(e){}}};
  function upd(list){var b=list.querySelectorAll('input'),n=0;b.forEach(function(x){if(x.checked)n++});list.querySelector('.check-t').textContent=n+' de '+b.length+' listos';list.querySelector('.bar i').style.width=(100*n/b.length)+'%';list.classList.toggle('done-all',n===b.length)}
  document.querySelectorAll('.check').forEach(function(list){list.querySelectorAll('input').forEach(function(x){x.checked=store.get('pz.'+x.dataset.k)==='1';x.addEventListener('change',function(){store.set('pz.'+x.dataset.k,x.checked?'1':'0');upd(list)})});upd(list)});
  var lb=document.querySelector('.lb'),lbi=lb.querySelector('img');
  document.querySelectorAll('.zoom').forEach(function(b){b.addEventListener('click',function(){lbi.src=b.querySelector('img').src;lbi.alt=b.querySelector('img').alt;lb.classList.add('on')})});
  lb.addEventListener('click',function(){lb.classList.remove('on')});
  document.addEventListener('keydown',function(e){if(e.key==='Escape')lb.classList.remove('on')});
  var up=document.querySelector('.up'),pr=document.querySelector('.prog');
  addEventListener('scroll',function(){var h=document.documentElement;up.classList.toggle('on',h.scrollTop>600);pr.style.width=(100*h.scrollTop/(h.scrollHeight-h.clientHeight))+'%'},{passive:true});
  up.addEventListener('click',function(){scrollTo({top:0,behavior:'smooth'})});
  var q=document.querySelector('#q'),secs=[].slice.call(document.querySelectorAll('.sec')),tiles=[].slice.call(document.querySelectorAll('.toc a')),empty=document.querySelector('.empty');
  q.addEventListener('input',function(){var t=q.value.trim().toLowerCase(),any=false;secs.forEach(function(s,i){var hit=!t||s.textContent.toLowerCase().indexOf(t)>=0;s.classList.toggle('hide',!hit);tiles[i].classList.toggle('hide',!hit);if(hit)any=true});empty.classList.toggle('hide',any)});
})();
