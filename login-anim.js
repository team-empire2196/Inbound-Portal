/**
 * login-anim.js - Login paint-splash reveal animation (add-on).
 * Does NOT touch login logic. Hands control back to the existing form.
 * Fallback: if anything fails, the card is shown immediately.
 */
(function () {
  const card = document.getElementById('loginCard');
  const boy = document.getElementById('animBoy');
  const splat = document.getElementById('paintSplat');
  const stream = document.getElementById('paintStream');
  const skipBtn = document.getElementById('skipAnimBtn');
  const scene = document.getElementById('animScene');

  if (!card) return;

  const reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  let done = false;

  function revealInstant() {
    if (done) return;
    done = true;
    card.classList.add('revealed');
    card.style.clipPath = 'none';
    card.style.opacity = '1';
    card.style.transform = 'none';
    if (boy) { boy.style.opacity = '0'; boy.style.pointerEvents = 'none'; }
    if (splat) { splat.style.opacity = '0'; }
    if (stream) { stream.style.opacity = '0'; }
    if (scene) { scene.classList.add('done'); }
    if (skipBtn) { skipBtn.style.display = 'none'; }
  }

  // Expose skip
  window.skipLoginAnim = revealInstant;
  if (skipBtn) skipBtn.addEventListener('click', revealInstant);

  if (reduced) { revealInstant(); return; }

  // Initial hidden state for animation
  card.style.opacity = '0';
  card.style.clipPath = 'circle(0% at 50% 55%)';
  card.style.transform = 'translateY(10px) scale(0.98)';
  if (boy) { boy.style.opacity = '0'; boy.style.transform = 'translateX(-60px)'; }
  if (splat) { splat.style.opacity = '0'; splat.style.transform = 'translate(-50%,-50%) scale(0.2)'; }
  if (stream) { stream.style.opacity = '0'; }

  const wait = (ms) => new Promise(r => setTimeout(r, ms));

  async function run() {
    try {
      // 1) Boy walks in
      await wait(250);
      if (done) return;
      if (boy) {
        boy.style.transition = 'opacity 500ms ease, transform 700ms cubic-bezier(.2,.8,.2,1)';
        boy.style.opacity = '1';
        boy.style.transform = 'translateX(0)';
      }

      // 2) Throw arm + paint stream
      await wait(750);
      if (done) return;
      const arm = document.getElementById('throwArm');
      const hand = document.getElementById('throwHand');
      if (arm) {
        arm.style.transition = 'transform 180ms ease';
        arm.style.transformOrigin = '122px 122px';
        arm.style.transform = 'rotate(-18deg)';
      }
      if (stream) {
        stream.style.transition = 'opacity 120ms ease';
        stream.style.opacity = '1';
      }

      // 3) Splat hits the card area
      await wait(220);
      if (done) return;
      if (stream) { stream.style.opacity = '0'; }
      if (splat) {
        splat.style.transition = 'opacity 120ms ease, transform 420ms cubic-bezier(.16,1,.3,1)';
        splat.style.opacity = '1';
        splat.style.transform = 'translate(-50%,-50%) scale(1)';
      }

      // 4) Card reveals through growing clip-path from splash
      await wait(180);
      if (done) return;
      card.style.transition = 'clip-path 900ms cubic-bezier(.16,1,.3,1), opacity 300ms ease, transform 700ms ease';
      card.style.opacity = '1';
      card.style.clipPath = 'circle(140% at 50% 55%)';
      card.style.transform = 'translateY(0) scale(1)';

      // 5) Fade boy and paint away, keep card clean
      await wait(700);
      if (done) return;
      if (splat) {
        splat.style.transition = 'opacity 600ms ease, transform 600ms ease';
        splat.style.opacity = '0';
        splat.style.transform = 'translate(-50%,-50%) scale(1.08)';
      }
      if (boy) {
        boy.style.transition = 'opacity 700ms ease, transform 700ms ease';
        boy.style.opacity = '0';
        boy.style.transform = 'translateX(-20px) translateY(10px)';
      }

      await wait(500);
      revealInstant();
    } catch (e) {
      console.warn('Login anim fallback:', e);
      revealInstant();
    }
  }

  // Run after DOM ready
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', run);
  } else {
    run();
  }

  // Safety fallback
  setTimeout(revealInstant, 4000);
})();
