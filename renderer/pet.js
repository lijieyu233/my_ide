// pet.js —— 桌面玩宠 A+B+C 系统（Pico 多角色分层 SVG / 独立气泡 / 自由拖拽贴边 / IDE 状态联动 / 番茄钟）
const Pet = (() => {
  const LS = {
    role: 'myide-pet',
    on: 'myide-pet-on',
    pos: 'myide-pet-pos',
    size: 'myide-pet-size',
    opacity: 'myide-pet-opacity',
    motion: 'myide-pet-motion',
    linkAi: 'myide-pet-link-ai',
    linkErr: 'myide-pet-link-err',
    linkGit: 'myide-pet-link-git',
    autoSleep: 'myide-pet-auto-sleep',
    customImg: 'myide-pet-custom-img',
  };

  function lsGet(key, fallback = '') {
    try {
      const v = localStorage.getItem(key);
      return v == null ? fallback : v;
    } catch {
      return fallback;
    }
  }
  function lsSet(key, val) {
    try { localStorage.setItem(key, String(val)); } catch {}
  }
  function lsDel(key) {
    try { localStorage.removeItem(key); } catch {}
  }

  // ---------- 1. 6 款 Pico 贴纸风 Q 版多态分层 SVG（统一 viewBox="0 0 128 128"）----------
  const S = 'stroke="#4a2c24" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"';

  function faceExprLayers({ eyeY = 67, mouthY = 82, blushY = 77 } = {}) {
    return `
      <g opacity="0.82">
        <ellipse cx="38" cy="${blushY}" rx="7.5" ry="4.2" fill="#ff9eb5"/>
        <ellipse cx="90" cy="${blushY}" rx="7.5" ry="4.2" fill="#ff9eb5"/>
        <path d="M35 ${blushY + 1} l2-3 M39 ${blushY + 1} l2-3 M87 ${blushY + 1} l2-3 M91 ${blushY + 1} l2-3" stroke="#ff6b93" stroke-width="1.4" stroke-linecap="round" opacity="0.65"/>
      </g>
      <g class="expr expr-idle">
        <g class="eye-open">
          <ellipse cx="47" cy="${eyeY}" rx="6.2" ry="7.6" fill="#4a2c24"/>
          <ellipse cx="81" cy="${eyeY}" rx="6.2" ry="7.6" fill="#4a2c24"/>
          <circle cx="44.8" cy="${eyeY - 2.8}" r="2.5" fill="#fff"/>
          <circle cx="78.8" cy="${eyeY - 2.8}" r="2.5" fill="#fff"/>
          <circle cx="48.8" cy="${eyeY + 2.6}" r="1.3" fill="#ffd9a0"/>
          <circle cx="82.8" cy="${eyeY + 2.6}" r="1.3" fill="#ffd9a0"/>
        </g>
        <path d="M58 ${mouthY} Q64 ${mouthY + 6} 70 ${mouthY}" fill="none" stroke="#4a2c24" stroke-width="2.8" stroke-linecap="round"/>
      </g>
      <g class="expr expr-happy">
        <path d="M39 ${eyeY + 1} Q47 ${eyeY - 8} 55 ${eyeY + 1}" fill="none" stroke="#4a2c24" stroke-width="3.6" stroke-linecap="round"/>
        <path d="M73 ${eyeY + 1} Q81 ${eyeY - 8} 89 ${eyeY + 1}" fill="none" stroke="#4a2c24" stroke-width="3.6" stroke-linecap="round"/>
        <path d="M56 ${mouthY - 2} Q64 ${mouthY + 11} 72 ${mouthY - 2} Z" fill="#e96a78" stroke="#4a2c24" stroke-width="2.6" stroke-linejoin="round"/>
        <path d="M59 ${mouthY + 3} Q64 ${mouthY + 6.5} 69 ${mouthY + 3}" fill="#ff9eb5"/>
      </g>
      <g class="expr expr-think">
        <ellipse cx="47" cy="${eyeY + 1}" rx="6" ry="5.5" fill="#4a2c24"/>
        <ellipse cx="81" cy="${eyeY + 1}" rx="6" ry="5.5" fill="#4a2c24"/>
        <path d="M39 ${eyeY - 5} L55 ${eyeY - 4}" stroke="#4a2c24" stroke-width="3.2" stroke-linecap="round"/>
        <path d="M73 ${eyeY - 4} L89 ${eyeY - 5}" stroke="#4a2c24" stroke-width="3.2" stroke-linecap="round"/>
        <circle cx="49" cy="${eyeY - 1}" r="2" fill="#fff"/>
        <circle cx="83" cy="${eyeY - 1}" r="2" fill="#fff"/>
        <path d="M60 ${mouthY + 2} Q64 ${mouthY} 68 ${mouthY + 2}" fill="none" stroke="#4a2c24" stroke-width="2.6" stroke-linecap="round"/>
      </g>
      <g class="expr expr-approval">
        <ellipse cx="47" cy="${eyeY - 1}" rx="6.8" ry="8.4" fill="#4a2c24"/>
        <ellipse cx="81" cy="${eyeY - 1}" rx="6.8" ry="8.4" fill="#4a2c24"/>
        <circle cx="44.5" cy="${eyeY - 4}" r="2.8" fill="#fff"/>
        <circle cx="78.5" cy="${eyeY - 4}" r="2.8" fill="#fff"/>
        <path d="M46 ${eyeY + 3} l2 2-2 2-2-2z M80 ${eyeY + 3} l2 2-2 2-2-2z" fill="#ffe066"/>
        <ellipse cx="64" cy="${mouthY + 2}" rx="4.6" ry="5.2" fill="#e96a78" stroke="#4a2c24" stroke-width="2.6"/>
      </g>
      <g class="expr expr-error">
        <path d="M41 ${eyeY - 5} L52 ${eyeY} L41 ${eyeY + 5}" fill="none" stroke="#4a2c24" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/>
        <path d="M87 ${eyeY - 5} L76 ${eyeY} L87 ${eyeY + 5}" fill="none" stroke="#4a2c24" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/>
        <path d="M56 ${mouthY + 3} Q60 ${mouthY - 1} 64 ${mouthY + 3} Q68 ${mouthY + 7} 72 ${mouthY + 3}" fill="none" stroke="#4a2c24" stroke-width="2.6" stroke-linecap="round"/>
      </g>
      <g class="expr expr-sleep">
        <path d="M40 ${eyeY + 1} Q47 ${eyeY + 6} 54 ${eyeY + 1}" fill="none" stroke="#4a2c24" stroke-width="3" stroke-linecap="round"/>
        <path d="M74 ${eyeY + 1} Q81 ${eyeY + 6} 88 ${eyeY + 1}" fill="none" stroke="#4a2c24" stroke-width="3" stroke-linecap="round"/>
        <circle cx="64" cy="${mouthY + 2}" r="2.6" fill="#e96a78" stroke="#4a2c24" stroke-width="2.2"/>
      </g>
    `;
  }

  const KASUMI_SVG = `
  <svg class="pet-svg" viewBox="0 0 128 128" aria-hidden="true">
    <path d="M27 56 C17 72 15 95 25 106 C30 100 32 94 35 88 L37 112 C48 109 80 109 91 112 L93 88 C96 94 98 100 103 106 C113 95 111 72 101 56 Z" fill="#7c4f41" ${S}/>
    <path d="M27 42 L20 15 L47 28 Z" fill="#8b5949" ${S}/>
    <path d="M101 42 L108 15 L81 28 Z" fill="#8b5949" ${S}/>
    <path d="M27 36 L25 22 L40 29 Z" fill="#6b4135"/>
    <path d="M101 36 L103 22 L88 29 Z" fill="#6b4135"/>
    <ellipse cx="64" cy="63" rx="37" ry="34" fill="#9a6453" ${S}/>
    <path d="M32 61 C32 41 96 41 96 61 C96 84 82 95 64 95 C46 95 32 84 32 61 Z" fill="#ffe5d6" ${S}/>
    <path d="M40 94 L88 94 L95 121 L33 121 Z" fill="#fffaf5" ${S}/>
    <path d="M44 94 L64 107 L84 94" fill="none" stroke="#4a2c24" stroke-width="2.8" stroke-linejoin="round"/>
    <path d="M56 104 L72 104 L69 119 L59 119 Z" fill="#e5484d" ${S}/>
    <path d="M58 110 L70 110" stroke="#ffd166" stroke-width="2" stroke-linecap="round"/>
    ${faceExprLayers({ eyeY: 68, mouthY: 82, blushY: 77 })}
    <path d="M27 56 C29 33 49 24 64 24 C79 24 99 33 101 56 C94 46 89 41 84 48 C81 40 75 38 69 51 C66 40 60 39 54 51 C50 40 44 42 40 50 C35 44 31 48 27 56 Z" fill="#9a6453" ${S}/>
    <path d="M41 37 Q54 32 64 34" fill="none" stroke="#be8470" stroke-width="2.4" stroke-linecap="round"/>
    <path d="M35 34 L37.2 38.6 L42.2 39.2 L38.5 42.6 L39.5 47.6 L35 45 L30.5 47.6 L31.5 42.6 L27.8 39.2 L32.8 38.6 Z" fill="#ff5c5c" stroke="#4a2c24" stroke-width="2.2" stroke-linejoin="round"/>
    <g>
      <path d="M107 62 L85 96" stroke="#3a231c" stroke-width="5.5" stroke-linecap="round"/>
      <path d="M107 62 L85 96" stroke="#f6e7d8" stroke-width="2.4" stroke-linecap="round"/>
      <path d="M104 59 L111 63 L109 67 L102 63 Z" fill="#d93848" stroke="#4a2c24" stroke-width="2.2"/>
      <path d="M77 91 L92 86 L97 97 L111 103 L98 117 L83 115 L79 122 L66 112 Z" fill="#c93142" ${S}/>
      <rect x="81" y="99" width="11" height="5" rx="1.5" transform="rotate(-35 86 101)" fill="#2d2624"/>
      <circle cx="98" cy="108" r="2.2" fill="#ffd166"/>
      <ellipse cx="83" cy="108" rx="6" ry="4.5" fill="#ffe5d6" stroke="#4a2c24" stroke-width="2.6"/>
      <ellipse cx="52" cy="109" rx="5.5" ry="4.5" fill="#ffe5d6" stroke="#4a2c24" stroke-width="2.6"/>
    </g>
  </svg>`;

  const MOCA_SVG = `
  <svg class="pet-svg" viewBox="0 0 128 128" aria-hidden="true">
    <path d="M25 60 C21 82 23 102 35 107 L93 107 C105 102 107 82 103 60 Z" fill="#bfa4a0" ${S}/>
    <path d="M62 24 C59 11 71 9 74 17 C69 17 66 20 65 25" fill="none" stroke="#4a2c24" stroke-width="3.2" stroke-linecap="round"/>
    <ellipse cx="64" cy="63" rx="36" ry="34" fill="#d4b9b4" ${S}/>
    <path d="M32 62 C32 42 96 42 96 62 C96 84 82 95 64 95 C46 95 32 84 32 62 Z" fill="#fff0e6" ${S}/>
    <path d="M38 94 L90 94 L97 121 L31 121 Z" fill="#89a894" ${S}/>
    <path d="M49 94 Q64 103 79 94" fill="none" stroke="#4a2c24" stroke-width="2.6"/>
    ${faceExprLayers({ eyeY: 68, mouthY: 82, blushY: 77 })}
    <path d="M27 59 C29 33 48 25 64 25 C80 25 99 33 101 59 C95 49 89 45 84 52 C80 42 73 43 68 53 C63 42 56 44 52 53 C46 43 38 45 35 53 C32 48 29 52 27 59 Z" fill="#d4b9b4" ${S}/>
    <g>
      <rect x="76" y="96" width="24" height="21" rx="5" fill="#fff7ed" ${S}/>
      <path d="M100 101 C108 101 108 111 100 111" fill="none" ${S}/>
      <ellipse cx="88" cy="97" rx="10" ry="3.2" fill="#8c583c" stroke="#4a2c24" stroke-width="2"/>
      <path d="M84 89 Q82 84 85 80 M92 89 Q90 84 93 80" fill="none" stroke="#e9d8cc" stroke-width="2.2" stroke-linecap="round"/>
      <ellipse cx="76" cy="107" rx="5.5" ry="4.5" fill="#fff0e6" stroke="#4a2c24" stroke-width="2.6"/>
    </g>
  </svg>`;

  const CAT_SVG = `
  <svg class="pet-svg" viewBox="0 0 128 128" aria-hidden="true">
    <path d="M90 106 C110 104 116 88 107 79 C100 74 94 81 98 88 C100 92 94 97 86 98" fill="#f7b96b" ${S}/>
    <path d="M29 48 L22 18 L51 31 Z" fill="#f7b96b" ${S}/>
    <path d="M99 48 L106 18 L77 31 Z" fill="#f7b96b" ${S}/>
    <path d="M31 42 L28 26 L44 33 Z" fill="#ff9eb5"/>
    <path d="M97 42 L100 26 L84 33 Z" fill="#ff9eb5"/>
    <path d="M40 88 C36 105 38 119 46 121 L82 121 C90 119 92 105 88 88 Z" fill="#f7b96b" ${S}/>
    <ellipse cx="64" cy="107" rx="15" ry="12" fill="#fff4e0"/>
    <ellipse cx="64" cy="62" rx="38" ry="33" fill="#f7b96b" ${S}/>
    <ellipse cx="64" cy="76" rx="22" ry="15" fill="#fff4e0"/>
    <path d="M58 30 L58 39 M64 29 L64 41 M70 30 L70 39" stroke="#d98236" stroke-width="3.2" stroke-linecap="round"/>
    <path d="M28 60 L36 62 M28 68 L35 68 M100 60 L92 62 M100 68 L93 68" stroke="#d98236" stroke-width="2.6" stroke-linecap="round"/>
    ${faceExprLayers({ eyeY: 61, mouthY: 75, blushY: 71 })}
    <path d="M61 69 L67 69 L64 73 Z" fill="#ff7c9c"/>
    <path d="M43 92 Q64 98 85 92" fill="none" stroke="#e5484d" stroke-width="5.5" stroke-linecap="round"/>
    <circle cx="64" cy="96" r="4.8" fill="#ffd166" stroke="#4a2c24" stroke-width="2.4"/>
    <rect x="52" y="103" width="24" height="17" rx="4" fill="#eef4ff" ${S}/>
    <text x="64" y="115" text-anchor="middle" font-size="9.5" font-weight="700" fill="#4a2c24" font-family="monospace">ESC</text>
    <ellipse cx="49" cy="110" rx="5.5" ry="4.5" fill="#fff4e0" stroke="#4a2c24" stroke-width="2.6"/>
    <ellipse cx="79" cy="110" rx="5.5" ry="4.5" fill="#fff4e0" stroke="#4a2c24" stroke-width="2.6"/>
  </svg>`;

  const DOG_SVG = `
  <svg class="pet-svg" viewBox="0 0 128 128" aria-hidden="true">
    <path d="M90 105 C107 101 112 85 103 80 C96 77 92 86 98 92" fill="#e5a95e" ${S}/>
    <path d="M29 48 L22 19 L50 32 Z" fill="#e5a95e" ${S}/>
    <path d="M99 48 L106 19 L78 32 Z" fill="#e5a95e" ${S}/>
    <path d="M32 42 L28 26 L44 34 Z" fill="#f7d6b0"/>
    <path d="M96 42 L100 26 L84 34 Z" fill="#f7d6b0"/>
    <path d="M40 88 C36 105 38 119 46 121 L82 121 C90 119 92 105 88 88 Z" fill="#e5a95e" ${S}/>
    <ellipse cx="64" cy="108" rx="15" ry="12" fill="#fff6eb"/>
    <ellipse cx="64" cy="62" rx="38" ry="33" fill="#e5a95e" ${S}/>
    <path d="M29 66 C34 55 51 54 64 62 C77 54 94 55 99 66 C98 85 83 95 64 95 C45 95 30 85 29 66 Z" fill="#fff6eb"/>
    <ellipse cx="47" cy="49" rx="4.6" ry="3.2" fill="#fff6eb"/>
    <ellipse cx="81" cy="49" rx="4.6" ry="3.2" fill="#fff6eb"/>
    ${faceExprLayers({ eyeY: 62, mouthY: 76, blushY: 72 })}
    <ellipse cx="64" cy="69" rx="4.8" ry="3.5" fill="#4a2c24"/>
    <circle cx="62.5" cy="67.8" r="1.2" fill="#fff"/>
    <path d="M42 91 Q64 98 86 91 L72 104 L64 97 L56 104 Z" fill="#52b788" ${S}/>
    <ellipse cx="48" cy="109" rx="5.5" ry="4.5" fill="#fff6eb" stroke="#4a2c24" stroke-width="2.6"/>
    <ellipse cx="80" cy="109" rx="5.5" ry="4.5" fill="#fff6eb" stroke="#4a2c24" stroke-width="2.6"/>
  </svg>`;

  const RABBIT_SVG = `
  <svg class="pet-svg" viewBox="0 0 128 128" aria-hidden="true">
    <path d="M31 46 C14 54 11 86 22 95 C30 99 37 86 36 66 Z" fill="#fff7ef" ${S}/>
    <path d="M97 46 C114 54 117 86 106 95 C98 99 91 86 92 66 Z" fill="#fff7ef" ${S}/>
    <ellipse cx="24" cy="74" rx="5" ry="13" transform="rotate(14 24 74)" fill="#ffc2d1"/>
    <ellipse cx="104" cy="74" rx="5" ry="13" transform="rotate(-14 104 74)" fill="#ffc2d1"/>
    <path d="M41 90 C38 106 40 119 48 121 L80 121 C88 119 90 106 87 90 Z" fill="#fff7ef" ${S}/>
    <ellipse cx="64" cy="61" rx="36" ry="33" fill="#fff7ef" ${S}/>
    <path d="M82 31 C88 29 93 34 90 42 C87 46 81 45 79 40 C77 35 78 32 82 31 Z" fill="#ff5c77" stroke="#4a2c24" stroke-width="2.4"/>
    <path d="M80 30 L85 27 L88 31" fill="#52b788" stroke="#4a2c24" stroke-width="2"/>
    ${faceExprLayers({ eyeY: 61, mouthY: 75, blushY: 71 })}
    <path d="M61 69 L67 69 L64 72 Z" fill="#ff7c9c"/>
    <g transform="rotate(-18 64 110)">
      <path d="M51 106 L77 106 L64 121 Z" fill="#ff8c42" stroke="#4a2c24" stroke-width="2.6" stroke-linejoin="round"/>
      <path d="M60 105 L58 98 M64 105 L64 97 M68 105 L70 98" stroke="#52b788" stroke-width="2.6" stroke-linecap="round"/>
    </g>
    <ellipse cx="50" cy="110" rx="5.5" ry="4.5" fill="#fff7ef" stroke="#4a2c24" stroke-width="2.6"/>
    <ellipse cx="78" cy="110" rx="5.5" ry="4.5" fill="#fff7ef" stroke="#4a2c24" stroke-width="2.6"/>
  </svg>`;

  const GHOST_SVG = `
  <svg class="pet-svg" viewBox="0 0 128 128" aria-hidden="true">
    <path d="M25 60 C25 27 103 27 103 60" fill="none" stroke="#4a5d73" stroke-width="6.5" stroke-linecap="round"/>
    <path d="M28 66 C28 36 44 26 64 26 C84 26 100 36 100 66 L100 107 C94 114 86 104 80 110 C74 116 68 106 64 110 C60 106 54 116 48 110 C42 104 34 114 28 107 Z" fill="#e6f4ff" ${S}/>
    <path d="M39 48 C44 37 54 34 62 34" fill="none" stroke="#ffffff" stroke-width="3.5" stroke-linecap="round"/>
    <rect x="19" y="53" width="12" height="24" rx="6" fill="#6ea8fe" ${S}/>
    <rect x="97" y="53" width="12" height="24" rx="6" fill="#6ea8fe" ${S}/>
    ${faceExprLayers({ eyeY: 64, mouthY: 78, blushY: 73 })}
    <path d="M52 93 L58 97 L52 101 M62 101 L71 101" fill="none" stroke="#4a5d73" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/>
  </svg>`;

  // ---------- 2. 6 款角色档案与性格台词库 ----------
  const ROLES = [
    {
      key: 'kasumi', name: '星音', tag: 'Pico 吉他手', svg: KASUMI_SVG,
      lines: {
        idle: ['キラドキ！今天的代码也很闪亮呢~', 'GO GO!! 写完这一段记得 Ctrl+S！', '旋律和逻辑都在节奏上哦♪', '累了就看看星光，我陪你一起 debug~'],
        petted: ['哇呀！摸头会更有灵感的♪', '嘿嘿~ 继续加油 GO GO!!', '收到满分能量补充！(★＞▽＜)'],
        think: ['正在认真推演中…稍等哦♪', '让我想想这段该怎么写更漂亮…'],
        approval: ['等一下！这里需要你点批准才会继续哦！', '有个高权限操作在等你确认~'],
        aiDone: ['キラドキ！AI 任务顺利完成了~', '搞定收工！快来看看结果吧♪'],
        error: ['呜哇！好像报错了，别慌我们一起看！', '哔啵—出了点小状况，我陪你排查！'],
        git: ['提交成功！代码库又闪亮了一点★', 'Git 提交稳稳落地，GO GO!!'],
        sleep: ['呼…在琴盒边小憩一下下…', 'Zzz…梦到满天都是星星…'],
        pomoDone: ['叮咚~ 番茄钟到啦！起来喝口水活动一下肩膀吧♪'],
      },
    },
    {
      key: 'moca', name: '眠茶', tag: 'Pico 茶点少女', svg: MOCA_SVG,
      lines: {
        idle: ['慢慢写就好…急的话容易漏分号哦~', '热可可刚泡好，要不要休息三分钟？', '这个架构看起来很松软可口呢…', '别太勉强自己呀，一步一步来~'],
        petted: ['唔…摸头的话…会更想打盹的…', '好啦好啦…给你分一半小面包…', '软绵绵的能量传输完成~'],
        think: ['慢慢思考中…不着急不着急…', '正在翻找最稳妥的写法…'],
        approval: ['那个…有个确认框在等你点一下哦~', '先看看权限请求再继续吧~'],
        aiDone: ['呼~ AI 终于跑完啦，辛苦了~', '顺利完成，喝口茶顺顺气吧~'],
        error: ['哎呀…报错了呢，深呼吸再看一眼日志？', '卡住了吗？慢慢排查，不急的~'],
        git: ['又存好一个安全检查点啦，安心~', '提交成功，可以放心去喝口水了~'],
        sleep: ['Zzz…面包…热可可…', '静静地打个盹…有事点我就醒…'],
        pomoDone: ['时间到啦~ 闭目养神 30 秒，再继续写吧~'],
      },
    },
    {
      key: 'cat', name: '橘团', tag: 'Pico 奶油橘猫', svg: CAT_SVG,
      lines: {
        idle: ['喵~ 注意坐姿，别把键盘压弯啦', '喵呜！记得常按 Ctrl+S 存小鱼干', '今天也是零 bug 的好天气喵~', '呼噜呼噜…监控一切正常喵'],
        petted: ['呼噜呼噜呼噜…好舒服喵♡', '喵呜~ 再摸两下就帮你抓 bug！', '蹭蹭手心~ 今天也超棒喵'],
        think: ['竖起耳朵听 AI 思考中喵…', '喵…正在认真推敲代码…'],
        approval: ['喵！快看右侧面板，它在等你点头呢！', '有重要确认卡住了，点一下批准吧喵！'],
        aiDone: ['喵哈！AI 顺利交卷啦~', '叼着成果回来啦，快表扬我喵！'],
        error: ['喵呜？！这只红字虫子从哪钻出来的！', '炸毛了喵…快一起看看报错信息'],
        git: ['踩着肉垫完成一次漂亮提交喵！', 'Git 记录稳稳落盘啦~'],
        sleep: ['蜷成一团打呼噜中…Zzz', '别吵…正在梦里追鼠标光标…'],
        pomoDone: ['喵呜！番茄钟响了，该站起来伸个大懒腰啦！'],
      },
    },
    {
      key: 'dog', name: '阿柴', tag: 'Pico 豆眉柴犬', svg: DOG_SVG,
      lines: {
        idle: ['汪！随时待命，有事叫我！', '摇摇尾巴~ 代码写得很稳健嘛', '汪呜，注意保护眼睛和脖子哦！', '全神贯注守在右下角放哨中！'],
        petted: ['汪汪！好开心好开心！！', '尾巴摇成螺旋桨啦~', '最喜欢被摸头了汪！'],
        think: ['歪头认真看着进度条中…汪', '正在紧盯执行状态！'],
        approval: ['汪汪！注意看！等待你确认审批哦！', '警报拉响：请点一下确认框！'],
        aiDone: ['汪！任务完美收工，请检阅！', '跑完啦！比预期还快呢汪！'],
        error: ['呜…好像哪里不对劲，快检查一下！', '汪呜，有报错冒出来了…'],
        git: ['漂亮！又完成一次扎实提交汪！', '稳稳存档，继续下一关！'],
        sleep: ['趴在脚边打盹中…Zzz', '耳朵还在听动静，放心睡一小会儿…'],
        pomoDone: ['汪！一个番茄钟结束啦，去倒杯水走两步吧！'],
      },
    },
    {
      key: 'rabbit', name: '绒团', tag: 'Pico 草莓垂耳兔', svg: RABBIT_SVG,
      lines: {
        idle: ['蹦蹦~ 今天也要保持好心情哦', '啃一口胡萝卜，继续消灭 bug！', '耳朵软软地垂下来陪你写代码~', '每完成一个小模块都是很棒的进步！'],
        petted: ['耳朵都要害羞地抖起来啦♡', '软乎乎的摸头最治愈了~', '给你一颗草莓味的好运加成！'],
        think: ['竖起大耳朵仔细运算中…', '稍等一下，马上就理出头绪~'],
        approval: ['轻轻拉拉你的袖子：这里需要确认一下~', '有审批等待中，别让它等太久哦'],
        aiDone: ['蹦蹦跳跳！任务圆满完成啦~', '一切顺顺利利，来看看结果吧！'],
        error: ['哇啊…吓得耳朵都翘起来了，快看看报错！', '别怕别怕，我们一行行排查~'],
        git: ['草莓印章盖好，提交顺利完成！', '清清爽爽又推了一版~'],
        sleep: ['抱紧胡萝卜睡着了…Zzz', '呼…软绵绵地休息中…'],
        pomoDone: ['叮~ 专注时段结束！眨眨眼看看远处吧~'],
      },
    },
    {
      key: 'ghost', name: '灵格', tag: '极简代码幽灵', svg: GHOST_SVG,
      lines: {
        idle: ['>_ 系统静默守护中。', 'Keep it simple, keep it calm.', '需要我时随时点我，平时隐身不打扰。', '低噪声模式运行良好。'],
        petted: ['>_ 收到一次愉悦信号 +1', '轻触反馈已记录 ✨', '保持专注，偶尔放松也很好。'],
        think: ['>_ 正在推理上下文…', '流式生成中…'],
        approval: ['[!] 挂起：等待用户批准权限。', '需要你介入确认才能继续。'],
        aiDone: ['[OK] 异步任务已完成。', '>_ 本轮生成结束。'],
        error: ['[ERR] 捕获到异常提示，请查看下方通知。', '>_ 检测到执行错误。'],
        git: ['[GIT] 提交已记录。', '>_ 变更已安全提交。'],
        sleep: ['>_ idle timeout · 进入低功耗休眠', 'Zzz…'],
        pomoDone: ['[TIMER] 本轮专注已结束，建议短暂离屏休息。'],
      },
    },
  ];

  // ---------- 3. 状态与持久化 ----------
  const DEFAULT_SLEEP_MS = 180000;
  let sleepDelayMs = DEFAULT_SLEEP_MS;
  const VALID_SIZES = [48, 60, 76];
  const VALID_MOTIONS = ['off', 'event', 'breathe'];

  function loadStoredPos() {
    try {
      const raw = lsGet(LS.pos, '');
      if (!raw) return { manualPos: null, peek: null };
      const parsed = JSON.parse(raw);
      if (parsed && Number.isFinite(parsed.x) && Number.isFinite(parsed.y)) {
        const peek = parsed.peek === 'left' || parsed.peek === 'right' ? parsed.peek : null;
        return { manualPos: { x: parsed.x, y: parsed.y }, peek };
      }
    } catch {}
    return { manualPos: null, peek: null };
  }

  function loadState() {
    const customImg = lsGet(LS.customImg, '');
    const rawRole = lsGet(LS.role, 'kasumi');
    let role = 'kasumi';
    if (rawRole === 'custom' && customImg) role = 'custom';
    else if (ROLES.some((r) => r.key === rawRole)) role = rawRole;

    const sizeNum = parseInt(lsGet(LS.size, '60'), 10);
    const size = VALID_SIZES.includes(sizeNum) ? sizeNum : 60;

    const opNum = parseInt(lsGet(LS.opacity, '100'), 10);
    const opacity = Number.isFinite(opNum) ? Math.min(100, Math.max(40, opNum)) : 100;

    const rawMotion = lsGet(LS.motion, 'event');
    const motion = VALID_MOTIONS.includes(rawMotion) ? rawMotion : 'event';

    const { manualPos, peek } = loadStoredPos();

    return {
      enabled: lsGet(LS.on, '1') !== '0',
      role,
      size,
      opacity,
      motion,
      linkAi: lsGet(LS.linkAi, '1') !== '0',
      linkErr: lsGet(LS.linkErr, '1') !== '0',
      linkGit: lsGet(LS.linkGit, '1') !== '0',
      autoSleep: lsGet(LS.autoSleep, '1') !== '0',
      customImg,
      mood: 'idle',
      manualPos,
      peek,
      pomoSec: 0,
      pomoTimer: null,
    };
  }

  let state = loadState();
  let petEl = null;
  let bodyEl = null;
  let visualEl = null;
  let badgeEl = null;
  let pomoPill = null;
  let bubbleEl = null;

  let hooked = false;
  let observersBound = false;
  let dragInfo = null;
  let suppressNextClick = false;
  let suppressResetTimer = null;
  let bubbleTimer = null;
  let moodRevertTimer = null;
  let jumpTimer = null;
  let sleepIdleTimer = null;
  let blinkTimer = null;
  let blinkClearTimer = null;
  let clickCount = 0;
  let clickTimer = null;
  let aiActiveMood = null; // null | 'think' | 'approval'
  let aiApprovalSpoken = false;
  let lastErrorBubbleAt = 0;
  let lastActivityAt = 0;

  const stateListeners = new Set();
  const notifyStateListeners = () => {
    const snap = getState();
    for (const cb of stateListeners) {
      try { cb(snap); } catch {}
    }
  };

  const getRole = () => ROLES.find((r) => r.key === state.role) || ROLES[0];
  const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
  const prefersReducedMotion = () => !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  const isFullscreen = () => document.body.classList.contains('browser-fullscreen') || document.body.classList.contains('editor-fullscreen');

  function escapeHtml(s) {
    return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  function toLocalImageSrc(raw) {
    const s = String(raw || '').trim();
    if (!s) return '';
    if (/^(data:|blob:|file:|https?:)/i.test(s)) return s;
    if (/^\\\\[^\\]/.test(s)) {
      const parts = s.replace(/^\\+/, '').split(/[\\/]+/).map(encodeURIComponent);
      return 'file://' + parts.join('/');
    }
    const norm = s.replace(/\\/g, '/').replace(/^\/+/, '');
    const parts = norm.split('/').map((seg, i) => (i === 0 && /^[A-Za-z]:$/.test(seg) ? seg : encodeURIComponent(seg)));
    return 'file:///' + parts.join('/');
  }

  function savePos() {
    if (!state.manualPos) {
      lsDel(LS.pos);
    } else {
      lsSet(LS.pos, JSON.stringify({
        x: Math.round(state.manualPos.x),
        y: Math.round(state.manualPos.y),
        peek: state.peek || null,
      }));
    }
  }

  // ---------- 4. DOM 创建与渲染 ----------
  function ensure() {
    if (petEl && petEl.isConnected && bubbleEl && bubbleEl.isConnected) return petEl;

    if (!bubbleEl || !bubbleEl.isConnected) {
      bubbleEl = document.getElementById('pet-bubble');
      if (!bubbleEl) {
        bubbleEl = document.createElement('div');
        bubbleEl.id = 'pet-bubble';
        bubbleEl.setAttribute('role', 'status');
        bubbleEl.setAttribute('aria-live', 'polite');
        bubbleEl.title = '点击关闭气泡';
        document.body.appendChild(bubbleEl);
      }
      bubbleEl.onclick = () => hideBubble();
    }

    if (!petEl || !petEl.isConnected) {
      petEl = document.getElementById('pet');
      if (!petEl) {
        petEl = document.createElement('div');
        petEl.id = 'pet';
        petEl.setAttribute('role', 'button');
        petEl.setAttribute('tabindex', '0');
        petEl.setAttribute('aria-label', '桌面玩宠');
        petEl.title = '点击互动 · 连点 3 次摸头 · 拖拽挪位 · 右键菜单';
        petEl.innerHTML = '<div id="pet-body"><div id="pet-visual"></div><div id="pet-badge"></div></div><div id="pet-pomo-pill">25:00</div>';
        document.body.appendChild(petEl);
      }
      bodyEl = petEl.querySelector('#pet-body');
      visualEl = petEl.querySelector('#pet-visual');
      badgeEl = petEl.querySelector('#pet-badge');
      pomoPill = petEl.querySelector('#pet-pomo-pill');
      bindPetEvents();
    }

    petEl.dataset.mood = state.mood;
    petEl.dataset.motion = state.motion;
    petEl.classList.toggle('motion-allowed', state.motion !== 'off');
    petEl.classList.toggle('hidden-pet', !state.enabled);

    renderVisual();
    renderBadge();
    renderPomoPill();
    applyPosition();
    bindObservers();
    scheduleBlink();
    resetSleepTimer();
    return petEl;
  }

  function renderVisual() {
    if (!visualEl) return;
    if (state.role === 'custom' && state.customImg) {
      const img = document.createElement('img');
      img.className = 'pet-custom-img';
      img.alt = '自定义桌面玩宠';
      img.src = toLocalImageSrc(state.customImg);
      img.onerror = () => {
        if (visualEl && visualEl.contains(img)) {
          visualEl.innerHTML = ROLES[0].svg;
        }
      };
      visualEl.replaceChildren(img);
    } else {
      visualEl.innerHTML = getRole().svg;
    }
  }

  function renderBadge() {
    if (!badgeEl) return;
    const m = state.mood;
    if (m === 'think') badgeEl.innerHTML = '<span class="pet-fx fx-think">···</span>';
    else if (m === 'approval') badgeEl.innerHTML = '<span class="pet-fx fx-approval">!</span>';
    else if (m === 'error') badgeEl.innerHTML = '<span class="pet-fx fx-error">!</span>';
    else if (m === 'sleep') badgeEl.innerHTML = '<span class="pet-fx fx-sleep">Zzz</span>';
    else if (m === 'petted') badgeEl.innerHTML = '<span class="pet-fx fx-heart">♥</span>';
    else if (m === 'happy') badgeEl.innerHTML = '<span class="pet-fx fx-star">★</span>';
    else badgeEl.innerHTML = '';
  }

  // ---------- 5. 定位、AI 面板避让、贴边与独立气泡 ----------
  function clampPos(x, y, peek = null) {
    const vw = window.innerWidth || 1024;
    const vh = window.innerHeight || 768;
    const maxY = Math.max(42, vh - state.size - 28);
    const cy = Math.min(maxY, Math.max(42, Number.isFinite(y) ? y : 42));
    if (peek === 'left') return { x: 0, y: cy };
    if (peek === 'right') return { x: Math.max(0, vw - state.size), y: cy };
    const maxX = Math.max(6, vw - state.size - 6);
    const cx = Math.min(maxX, Math.max(6, Number.isFinite(x) ? x : 6));
    return { x: cx, y: cy };
  }

  function defaultAutoPos() {
    const vw = window.innerWidth || 1024;
    const vh = window.innerHeight || 768;
    const sbH = 22;
    const bottomGap = 12;
    const y = Math.max(42, vh - sbH - state.size - bottomGap);

    const aiEl = document.getElementById('ai-panel');
    const aiVisible = !!(aiEl && !aiEl.classList.contains('hidden') && !document.body.classList.contains('rsb-collapsed'));
    let x;
    if (aiVisible) {
      const rect = aiEl.getBoundingClientRect ? aiEl.getBoundingClientRect() : null;
      if (rect && rect.width > 0) {
        x = Math.max(12, rect.left - state.size - 14);
      } else {
        const w = parseFloat(aiEl.style?.width) || parseFloat(lsGet('myide-ai-width:v2', '')) || window.App?.LAYOUT?.ai?.def || 380;
        x = Math.max(12, vw - w - 14 - state.size);
      }
    } else {
      x = Math.max(12, vw - 16 - state.size);
    }
    return { x: Math.round(x), y: Math.round(y) };
  }

  function getPetBounds() {
    if (!petEl) return { left: 0, top: 0, right: state.size, bottom: state.size, width: state.size, height: state.size };
    const r = petEl.getBoundingClientRect ? petEl.getBoundingClientRect() : null;
    if (r && r.width > 0 && r.height > 0) return r;
    const left = parseFloat(petEl.style.left) || 0;
    const top = parseFloat(petEl.style.top) || 0;
    return { left, top, right: left + state.size, bottom: top + state.size, width: state.size, height: state.size };
  }

  function applyPosition() {
    if (!petEl) return;
    const pos = state.manualPos
      ? clampPos(state.manualPos.x, state.manualPos.y, state.peek)
      : defaultAutoPos();
    if (state.manualPos) state.manualPos = pos;

    petEl.style.left = Math.round(pos.x) + 'px';
    petEl.style.top = Math.round(pos.y) + 'px';
    petEl.style.right = 'auto';
    petEl.style.bottom = 'auto';
    petEl.style.width = state.size + 'px';
    petEl.style.height = state.size + 'px';
    petEl.style.opacity = String(state.opacity / 100);

    petEl.classList.toggle('peek-left', state.peek === 'left');
    petEl.classList.toggle('peek-right', state.peek === 'right');

    if (bubbleEl && bubbleEl.classList.contains('show')) positionBubble();
  }

  function positionBubble() {
    if (!bubbleEl || !petEl) return;
    const vw = window.innerWidth || 1024;
    const vh = window.innerHeight || 768;
    const r = getPetBounds();
    const bw = bubbleEl.offsetWidth || Math.min(240, Math.max(96, (bubbleEl.textContent || '').length * 12 + 24));
    const bh = bubbleEl.offsetHeight || 38;
    const margin = 10;

    // 垂直：默认放在玩宠上方，接近顶栏时自动下翻
    let top = r.top - bh - margin;
    let placeY = 'top';
    if (top < 42) {
      top = r.bottom + margin;
      placeY = 'bottom';
    }
    top = Math.max(42, Math.min(vh - bh - 28, top));

    // 水平：默认居中，贴近左右边界或半隐藏态时智能翻转对齐
    let left = r.left + r.width / 2 - bw / 2;
    let placeX = 'center';
    if (state.peek === 'left' || r.left < 16 || left < 10) {
      left = state.peek === 'left' ? Math.max(10, r.right + 8) : Math.max(10, r.left);
      placeX = 'right';
    } else if (state.peek === 'right' || r.right > vw - 16 || left + bw > vw - 10) {
      left = state.peek === 'right' ? Math.max(10, r.left - bw - 8) : Math.min(vw - bw - 10, r.right - bw);
      placeX = 'left';
    }
    left = Math.max(10, Math.min(vw - bw - 10, left));

    bubbleEl.dataset.placeY = placeY;
    bubbleEl.dataset.placeX = placeX;
    bubbleEl.style.left = Math.round(left) + 'px';
    bubbleEl.style.top = Math.round(top) + 'px';
  }

  function hideBubble() {
    clearTimeout(bubbleTimer);
    bubbleTimer = null;
    if (bubbleEl) bubbleEl.classList.remove('show');
  }

  function speakBubble(text, tone = 'normal', duration = 3200) {
    if (!state.enabled || !text || isFullscreen()) return;
    ensure();
    bubbleEl.className = '';
    if (tone === 'approval') bubbleEl.classList.add('tone-approval');
    else if (tone === 'error') bubbleEl.classList.add('tone-error');
    else if (tone === 'ok') bubbleEl.classList.add('tone-ok');
    const name = state.role === 'custom' ? '自定义' : getRole().name;
    bubbleEl.innerHTML = `<span class="pet-bubble-tag">[${escapeHtml(name)}]</span>${escapeHtml(text)}`;
    bubbleEl.classList.add('show');
    positionBubble();
    clearTimeout(bubbleTimer);
    if (duration > 0) {
      bubbleTimer = setTimeout(() => {
        if (bubbleEl) bubbleEl.classList.remove('show');
      }, duration);
    }
  }

  // ---------- 6. 情绪、动画、眨眼与休眠 ----------
  function triggerJump() {
    if (!state.enabled || state.motion === 'off' || prefersReducedMotion()) return;
    ensure();
    petEl.classList.remove('jumping', 'speaking');
    void petEl.offsetWidth;
    petEl.classList.add('jumping', 'speaking');
    clearTimeout(jumpTimer);
    jumpTimer = setTimeout(() => {
      if (petEl) petEl.classList.remove('jumping', 'speaking');
    }, 580);
  }

  function setMood(mood, { bubbleText = '', tone = 'normal', revertAfter = 0, jump = false, bubbleDuration } = {}) {
    state.mood = mood;
    if (petEl) petEl.dataset.mood = mood;
    renderBadge();
    if (mood === 'error' && petEl) petEl.classList.remove('jumping', 'speaking');
    if (jump) triggerJump();
    if (bubbleText) {
      const dur = bubbleDuration != null ? bubbleDuration : (mood === 'approval' ? 6000 : 3200);
      speakBubble(bubbleText, tone, dur);
    }
    clearTimeout(moodRevertTimer);
    moodRevertTimer = null;
    if (revertAfter > 0) {
      moodRevertTimer = setTimeout(() => {
        if (state.mood === mood) {
          setMood(aiActiveMood || 'idle');
        }
      }, revertAfter);
    }
    resetSleepTimer();
    notifyStateListeners();
  }

  function scheduleBlink() {
    clearTimeout(blinkTimer);
    blinkTimer = setTimeout(() => {
      if (state.enabled && state.mood === 'idle' && state.motion !== 'off'
        && !prefersReducedMotion() && !document.body.classList.contains('win-blurred') && !isFullscreen() && petEl) {
        petEl.classList.add('blinking');
        clearTimeout(blinkClearTimer);
        blinkClearTimer = setTimeout(() => { petEl?.classList.remove('blinking'); }, 140);
      }
      scheduleBlink();
    }, 3600 + Math.random() * 2800);
  }

  function resetSleepTimer() {
    clearTimeout(sleepIdleTimer);
    sleepIdleTimer = null;
    if (!state.autoSleep || !state.enabled || aiActiveMood) return;
    sleepIdleTimer = setTimeout(() => {
      if (state.enabled && state.autoSleep && state.mood === 'idle' && !aiActiveMood && !state.pomoTimer) {
        setMood('sleep', { bubbleText: pick(getRole().lines.sleep) });
      }
    }, sleepDelayMs);
  }

  // ---------- 7. 极简番茄钟 ----------
  function formatSec(sec) {
    const s = Math.max(0, Math.floor(sec));
    const m = String(Math.floor(s / 60)).padStart(2, '0');
    const r = String(s % 60).padStart(2, '0');
    return `${m}:${r}`;
  }

  function renderPomoPill() {
    if (!pomoPill) return;
    if (state.pomoTimer && state.pomoSec > 0) {
      pomoPill.textContent = formatSec(state.pomoSec);
      pomoPill.classList.add('show');
    } else {
      pomoPill.classList.remove('show');
    }
  }

  function startPomodoro(seconds = 25 * 60) {
    const total = Math.max(1, Math.round(Number(seconds) || 25 * 60));
    if (!state.enabled) setPetOn(true);
    ensure();
    stopPomodoro(false);
    state.pomoSec = total;
    state.pomoTimer = setInterval(() => {
      state.pomoSec--;
      if (state.pomoSec <= 0) {
        stopPomodoro(false);
        setMood('happy', {
          bubbleText: pick(getRole().lines.pomoDone),
          tone: 'ok',
          revertAfter: 4800,
          jump: true,
          bubbleDuration: 5200,
        });
      } else {
        renderPomoPill();
      }
    }, 1000);
    renderPomoPill();
    speakBubble(total <= 60 ? `已开启 ${total} 秒专注计时~` : `已开启 ${Math.round(total / 60)} 分钟专注番茄钟，加油！`, 'ok', 2800);
    triggerJump();
    notifyStateListeners();
  }

  function stopPomodoro(notify = true) {
    if (state.pomoTimer) {
      clearInterval(state.pomoTimer);
      state.pomoTimer = null;
    }
    state.pomoSec = 0;
    renderPomoPill();
    if (notify && state.enabled) speakBubble('已停止当前番茄钟。', 'normal', 2200);
    notifyStateListeners();
  }

  function togglePomodoro() {
    if (state.pomoTimer) {
      stopPomodoro(true);
      return false;
    }
    startPomodoro(25 * 60);
    return true;
  }

  // ---------- 8. 交互：拖拽 / 贴边 / 单击 / 三连点摸头 / 审批跳转 / 右键菜单 ----------
  function focusApprovalOrAiPanel() {
    try { window.App?.showAi?.(); } catch {}
    const aiPanel = document.getElementById('ai-panel');
    if (aiPanel) {
      const target = aiPanel.querySelector('.ai-dsh-permission, .ai-dsh-question, .ai-codex-question-docked, #ai-runstate');
      if (target) {
        try { target.scrollIntoView?.({ block: 'nearest' }); } catch {}
        const actionBtn = target.querySelector('button:not(:disabled)');
        if (actionBtn) try { actionBtn.focus?.({ preventScroll: true }); } catch {}
      } else {
        try { document.getElementById('ai-input')?.focus?.({ preventScroll: true }); } catch {}
      }
    }
    speakBubble('已为你定位到 AI 审批 / 对话面板！', 'ok', 2400);
    triggerJump();
  }

  function handleTap() {
    resetSleepTimer();
    if (state.peek) {
      const wasLeft = state.peek === 'left';
      state.peek = null;
      const curY = state.manualPos ? state.manualPos.y : getPetBounds().top;
      state.manualPos = clampPos(wasLeft ? 16 : (window.innerWidth || 1024) - state.size - 16, curY);
      savePos();
      applyPosition();
      speakBubble('我回来啦！', 'normal', 2200);
      triggerJump();
      notifyStateListeners();
      return;
    }

    if (state.mood === 'approval') {
      focusApprovalOrAiPanel();
      return;
    }

    if (state.mood === 'petted') {
      setMood('petted', { bubbleText: pick(getRole().lines.petted), tone: 'ok', revertAfter: 2600 });
      return;
    }

    clickCount++;
    clearTimeout(clickTimer);
    clickTimer = setTimeout(() => { clickCount = 0; }, 650);

    if (clickCount >= 3) {
      clickCount = 0;
      setMood('petted', { bubbleText: pick(getRole().lines.petted), tone: 'ok', revertAfter: 2600 });
    } else if (aiActiveMood === 'think') {
      triggerJump();
      speakBubble(pick(getRole().lines.think), 'normal', 2400);
    } else {
      setMood('happy', { bubbleText: pick(getRole().lines.idle), revertAfter: 1800, jump: true });
    }
  }

  function closeCtxMenu() {
    const menu = document.getElementById('ctx-menu');
    if (menu && menu.classList.contains('pet-ctx-menu')) {
      menu.classList.add('hidden');
      menu.classList.remove('pet-ctx-menu');
    }
  }

  function openCtxMenu(x, y) {
    hideBubble();
    const menu = window.App?.resetCtxMenu?.('pet-ctx-menu') || document.getElementById('ctx-menu');
    if (!menu) return;
    if (!window.App?.resetCtxMenu) {
      menu.className = 'pet-ctx-menu';
      menu.replaceChildren();
    }
    menu.setAttribute('role', 'menu');
    menu.setAttribute('aria-label', '桌面玩宠菜单');

    const addItem = (label, { sub = '', danger = false, onClick }) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'ctx-item pet-ctx-row' + (danger ? ' danger' : '');
      btn.setAttribute('role', 'menuitem');
      const left = document.createElement('span');
      left.textContent = label;
      btn.appendChild(left);
      if (sub) {
        const right = document.createElement('span');
        right.className = 'pet-ctx-sub';
        right.textContent = sub;
        btn.appendChild(right);
      }
      btn.onclick = (ev) => {
        ev.stopPropagation();
        closeCtxMenu();
        onClick();
      };
      menu.appendChild(btn);
    };

    const addSep = () => {
      const s = document.createElement('div');
      s.className = 'ctx-sep';
      menu.appendChild(s);
    };

    for (const r of ROLES) {
      addItem((state.role === r.key ? '● ' : '　 ') + r.name, {
        sub: r.tag.replace(/^Pico\s+/, ''),
        onClick: () => setPet(r.key),
      });
    }
    if (state.customImg) {
      addItem((state.role === 'custom' ? '● ' : '　 ') + '自定义形象', {
        sub: '本地图片',
        onClick: () => setPet('custom'),
      });
    }

    addSep();
    if (state.pomoTimer) {
      addItem('⏹ 停止番茄钟', { sub: formatSec(state.pomoSec), onClick: () => stopPomodoro(true) });
    } else {
      addItem('🍅 开启 25 分钟番茄钟', { onClick: () => startPomodoro(25 * 60) });
    }

    addItem(state.peek ? '👀 取消贴边隐藏' : '🙈 贴边躲起来', {
      onClick: () => togglePeek(),
    });
    addItem('↩ 恢复默认位置', {
      onClick: () => resetPosition(),
    });
    addItem('⚙ 桌面玩宠设置…', {
      onClick: () => openSettings(),
    });

    addSep();
    addItem('✕ 隐藏桌面玩宠', {
      danger: true,
      onClick: () => setPetOn(false),
    });

    menu.classList.remove('hidden');
    const vw = window.innerWidth || 1024;
    const vh = window.innerHeight || 768;
    const mw = menu.offsetWidth || 204;
    const mh = menu.offsetHeight || 280;
    const cx = Number.isFinite(x) ? x : getPetBounds().left;
    const cy = Number.isFinite(y) ? y : getPetBounds().top;
    menu.style.left = Math.max(8, Math.min(cx - mw, vw - mw - 8)) + 'px';
    menu.style.top = Math.max(8, Math.min(cy - mh - 6, vh - mh - 8)) + 'px';
  }

  function bindPetEvents() {
    if (!petEl || petEl.__petBound) return;
    petEl.__petBound = true;

    petEl.addEventListener('pointerdown', (e) => {
      if (e.button != null && e.button !== 0) return;
      closeCtxMenu();
      clearTimeout(suppressResetTimer);
      suppressNextClick = false;
      const b = getPetBounds();
      dragInfo = {
        id: e.pointerId ?? 'mouse',
        startX: e.clientX || 0,
        startY: e.clientY || 0,
        origX: b.left,
        origY: b.top,
        moved: false,
      };
      try { petEl.setPointerCapture?.(e.pointerId); } catch {}
    });

    petEl.addEventListener('click', (e) => {
      e.stopPropagation();
      if (suppressNextClick) {
        suppressNextClick = false;
        return;
      }
      handleTap();
    });

    petEl.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        handleTap();
      }
    });

    petEl.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      e.stopPropagation();
      openCtxMenu(e.clientX, e.clientY);
    });
  }

  function bindObservers() {
    if (observersBound) return;
    observersBound = true;

    document.addEventListener('pointermove', (e) => {
      if (!dragInfo) return;
      const pid = e.pointerId ?? 'mouse';
      if (pid !== dragInfo.id) return;
      const dx = (e.clientX || 0) - dragInfo.startX;
      const dy = (e.clientY || 0) - dragInfo.startY;
      if (!dragInfo.moved && Math.hypot(dx, dy) > 5) {
        dragInfo.moved = true;
        suppressNextClick = true;
        state.peek = null;
        petEl?.classList.add('dragging');
        hideBubble();
      }
      if (dragInfo.moved) {
        state.manualPos = clampPos(dragInfo.origX + dx, dragInfo.origY + dy);
        applyPosition();
      }
    });

    const finishDrag = (e, cancelled = false) => {
      if (!dragInfo) return;
      const pid = e.pointerId ?? 'mouse';
      if (pid !== dragInfo.id) return;
      const wasMoved = dragInfo.moved;
      dragInfo = null;
      petEl?.classList.remove('dragging');
      try { petEl?.releasePointerCapture?.(e.pointerId); } catch {}

      if (cancelled) {
        clearTimeout(suppressResetTimer);
        suppressResetTimer = setTimeout(() => { suppressNextClick = false; }, 60);
        return;
      }

      if (wasMoved && state.manualPos) {
        const vw = window.innerWidth || 1024;
        if (state.manualPos.x <= 12) {
          state.manualPos.x = 0;
          state.peek = 'left';
        } else if (state.manualPos.x >= vw - state.size - 12) {
          state.manualPos.x = Math.max(0, vw - state.size);
          state.peek = 'right';
        }
        savePos();
        applyPosition();
        notifyStateListeners();
        clearTimeout(suppressResetTimer);
        suppressResetTimer = setTimeout(() => { suppressNextClick = false; }, 0);
        return;
      }

      suppressNextClick = true;
      clearTimeout(suppressResetTimer);
      suppressResetTimer = setTimeout(() => { suppressNextClick = false; }, 0);
      handleTap();
    };

    document.addEventListener('pointerup', (e) => finishDrag(e, false));
    document.addEventListener('pointercancel', (e) => finishDrag(e, true));

    document.addEventListener('click', (e) => {
      const menu = document.getElementById('ctx-menu');
      if (menu && menu.classList.contains('pet-ctx-menu') && !menu.contains(e.target)) {
        closeCtxMenu();
      }
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') closeCtxMenu();
      const now = Date.now();
      if (now - lastActivityAt > 4000) {
        lastActivityAt = now;
        if (state.mood === 'idle') resetSleepTimer();
      }
    }, { passive: true });
    document.addEventListener('pointerdown', () => {
      const now = Date.now();
      if (now - lastActivityAt > 4000) {
        lastActivityAt = now;
        if (state.mood === 'idle') resetSleepTimer();
      }
    }, { passive: true });

    window.addEventListener('resize', () => {
      if ((window.innerWidth || 0) < 120 || (window.innerHeight || 0) < 120) return;
      if (state.manualPos) {
        state.manualPos = clampPos(state.manualPos.x, state.manualPos.y, state.peek);
        savePos();
      }
      applyPosition();
    });

    window.addEventListener('blur', () => {
      document.body.classList.add('win-blurred');
      closeCtxMenu();
    });
    window.addEventListener('focus', () => {
      document.body.classList.remove('win-blurred');
    });

    if (typeof MutationObserver === 'function') {
      const mo = new MutationObserver(() => {
        if (isFullscreen()) hideBubble();
        applyPosition();
      });
      mo.observe(document.body, { attributes: true, attributeFilter: ['class'] });
      const aiPanel = document.getElementById('ai-panel');
      if (aiPanel) {
        mo.observe(aiPanel, { attributes: true, attributeFilter: ['class', 'style'] });
      }
    }
  }

  // ---------- 9. 公开控制与设置同步 ----------
  function setPet(key, { silent = false } = {}) {
    let nextRole = 'kasumi';
    if (key === 'custom' && state.customImg) nextRole = 'custom';
    else if (ROLES.some((r) => r.key === key)) nextRole = key;

    state.role = nextRole;
    lsSet(LS.role, nextRole);
    ensure();
    renderVisual();
    if (!silent && state.enabled) {
      setMood('happy', { bubbleText: pick(getRole().lines.idle), revertAfter: 2000, jump: true });
    } else {
      notifyStateListeners();
    }
    return nextRole;
  }

  function nextRole() {
    const keys = ROLES.map((r) => r.key);
    if (state.customImg) keys.push('custom');
    const idx = keys.indexOf(state.role);
    const next = keys[(idx + 1) % keys.length];
    if (!state.enabled) setPetOn(true);
    return setPet(next);
  }

  function setPetOn(on) {
    state.enabled = !!on;
    lsSet(LS.on, state.enabled ? '1' : '0');
    if (state.enabled) {
      ensure();
      petEl.classList.remove('hidden-pet');
      applyPosition();
      triggerJump();
    } else {
      if (petEl) petEl.classList.add('hidden-pet');
      hideBubble();
      closeCtxMenu();
      stopPomodoro(false);
    }
    const cb = document.getElementById('pet-enable');
    if (cb && cb.checked !== state.enabled) cb.checked = state.enabled;
    notifyStateListeners();
    return state.enabled;
  }

  function toggleOn() {
    return setPetOn(!state.enabled);
  }

  function isOn() {
    return state.enabled;
  }

  function resetPosition() {
    state.manualPos = null;
    state.peek = null;
    savePos();
    if (!state.enabled) setPetOn(true);
    ensure();
    applyPosition();
    triggerJump();
    notifyStateListeners();
  }

  function togglePeek() {
    if (!state.enabled) setPetOn(true);
    ensure();
    if (state.peek) {
      const wasLeft = state.peek === 'left';
      state.peek = null;
      const curY = state.manualPos ? state.manualPos.y : getPetBounds().top;
      state.manualPos = clampPos(wasLeft ? 16 : (window.innerWidth || 1024) - state.size - 16, curY);
      savePos();
      applyPosition();
      speakBubble('我回来啦！', 'normal', 2000);
      triggerJump();
    } else {
      const b = getPetBounds();
      const vw = window.innerWidth || 1024;
      const goLeft = b.left < vw / 2;
      state.manualPos = clampPos(goLeft ? 0 : vw - state.size, b.top, goLeft ? 'left' : 'right');
      state.peek = goLeft ? 'left' : 'right';
      hideBubble();
      savePos();
      applyPosition();
    }
    notifyStateListeners();
    return state.peek;
  }

  function updateSettings(patch = {}) {
    if (patch.size != null) {
      const n = parseInt(patch.size, 10);
      state.size = VALID_SIZES.includes(n) ? n : 60;
      lsSet(LS.size, state.size);
    }
    if (patch.opacity != null) {
      const op = Math.min(100, Math.max(40, Math.round(Number(patch.opacity) || 100)));
      state.opacity = op;
      lsSet(LS.opacity, op);
    }
    if (patch.motion != null && VALID_MOTIONS.includes(patch.motion)) {
      state.motion = patch.motion;
      lsSet(LS.motion, state.motion);
      if (petEl) {
        petEl.dataset.motion = state.motion;
        petEl.classList.toggle('motion-allowed', state.motion !== 'off');
      }
    }
    if (patch.linkAi != null) {
      state.linkAi = !!patch.linkAi;
      lsSet(LS.linkAi, state.linkAi ? '1' : '0');
      if (!state.linkAi && (state.mood === 'think' || state.mood === 'approval')) {
        aiActiveMood = null;
        setMood('idle');
      }
    }
    if (patch.linkErr != null) {
      state.linkErr = !!patch.linkErr;
      lsSet(LS.linkErr, state.linkErr ? '1' : '0');
      if (!state.linkErr && state.mood === 'error') setMood(aiActiveMood || 'idle');
    }
    if (patch.linkGit != null) {
      state.linkGit = !!patch.linkGit;
      lsSet(LS.linkGit, state.linkGit ? '1' : '0');
    }
    if (patch.autoSleep != null) {
      state.autoSleep = !!patch.autoSleep;
      lsSet(LS.autoSleep, state.autoSleep ? '1' : '0');
      if (!state.autoSleep && state.mood === 'sleep') setMood(aiActiveMood || 'idle');
      else resetSleepTimer();
    }
    if (patch.customImg !== undefined) {
      state.customImg = String(patch.customImg || '').trim();
      if (state.customImg) lsSet(LS.customImg, state.customImg);
      else lsDel(LS.customImg);
    }
    applyPosition();
    renderVisual();
    notifyStateListeners();
    return getState();
  }

  async function pickCustomImage() {
    const pick = window.myIDE?.fs?.pickImage;
    if (typeof pick !== 'function') return null;
    let p = null;
    try { p = await pick(); } catch { return null; }
    if (!p) return null;
    updateSettings({ customImg: String(p) });
    setPet('custom');
    return String(p);
  }

  function clearCustomImage() {
    updateSettings({ customImg: '' });
    if (state.role === 'custom') setPet('kasumi', { silent: true });
    else notifyStateListeners();
  }

  function openSettings() {
    if (!window.Settings?.open) return;
    window.Settings.open('font');
    const fold = document.getElementById('set-pet-fold');
    if (fold) {
      fold.open = true;
      try { fold.scrollIntoView?.({ block: 'nearest' }); } catch {}
    }
  }

  // ---------- 10. IDE 工作流状态联动（AI / 报错 / Git）----------
  function onAiState({ state: aiState, label = '', silent = false } = {}) {
    if (!state.enabled || !state.linkAi) return;
    ensure();
    if (aiState === 'approval') {
      if (state.mood !== 'approval') {
        aiApprovalSpoken = false;
      }
      aiActiveMood = 'approval';
      if (!silent && !aiApprovalSpoken) {
        aiApprovalSpoken = true;
        setMood('approval', {
          bubbleText: label && /等待权限审批/.test(label) ? pick(getRole().lines.approval) : (label || pick(getRole().lines.approval)),
          tone: 'approval',
          jump: true,
        });
      } else if (state.mood !== 'approval') {
        setMood('approval');
      }
      return;
    }

    aiApprovalSpoken = false;
    if (aiState === 'think') {
      aiActiveMood = 'think';
      if (state.mood !== 'think') {
        setMood('think');
      } else {
        resetSleepTimer();
      }
      return;
    }

    aiActiveMood = null;
    if (aiState === 'done') {
      setMood('happy', { bubbleText: pick(getRole().lines.aiDone), tone: 'ok', revertAfter: 3400, jump: true });
    } else if (aiState === 'error') {
      if (state.linkErr) {
        setMood('error', { bubbleText: pick(getRole().lines.error), tone: 'error', revertAfter: 3600 });
      } else {
        setMood('idle');
      }
    } else if (aiState === 'idle') {
      if (state.mood === 'think' || state.mood === 'approval') {
        setMood('idle');
      }
    }
  }

  function onGitCommit() {
    if (!state.enabled || !state.linkGit) return;
    ensure();
    setMood('happy', { bubbleText: pick(getRole().lines.git), tone: 'ok', revertAfter: 3200, jump: true });
  }

  function onToast(_msg, type) {
    if (!state.enabled) return;
    if (type === 'err') {
      if (!state.linkErr) return;
      ensure();
      const now = Date.now();
      const shouldSpeak = state.mood !== 'error' && now - lastErrorBubbleAt > 3500;
      if (shouldSpeak) lastErrorBubbleAt = now;
      setMood('error', {
        bubbleText: shouldSpeak ? pick(getRole().lines.error) : '',
        tone: 'error',
        revertAfter: 3400,
      });
      return;
    }
    triggerJump();
  }

  function speak() {
    if (!state.enabled) return;
    triggerJump();
  }

  function hook() {
    if (hooked) return;
    if (typeof MI === 'undefined' || !MI.toast) return;
    hooked = true;
    if (state.enabled) ensure();
    const orig = MI.toast;
    MI.toast = function (msg, type, ...rest) {
      const r = orig.call(MI, msg, type, ...rest);
      if (r) {
        try { onToast(msg, type); } catch {}
      }
      return r;
    };
  }

  function getState() {
    return {
      enabled: state.enabled,
      role: state.role,
      roleName: state.role === 'custom' ? '自定义形象' : getRole().name,
      size: state.size,
      opacity: state.opacity,
      motion: state.motion,
      linkAi: state.linkAi,
      linkErr: state.linkErr,
      linkGit: state.linkGit,
      autoSleep: state.autoSleep,
      customImg: state.customImg,
      mood: state.mood,
      manualPos: state.manualPos ? { ...state.manualPos } : null,
      peek: state.peek,
      pomoActive: !!state.pomoTimer,
      pomoSec: state.pomoSec,
    };
  }

  function onStateChange(cb) {
    if (typeof cb !== 'function') return () => {};
    stateListeners.add(cb);
    return () => stateListeners.delete(cb);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', hook);
  else hook();

  return {
    ROLES,
    PETS: ROLES,
    speak,
    hook,
    setPet,
    selectRole: setPet,
    nextRole,
    setPetOn,
    toggleOn,
    isOn,
    resetPosition,
    togglePeek,
    syncLayout: applyPosition,
    getSettings: getState,
    getState,
    updateSettings,
    pickCustomImage,
    clearCustomImage,
    openSettings,
    startPomodoro,
    stopPomodoro,
    togglePomodoro,
    getPomodoroState: () => ({ active: !!state.pomoTimer, seconds: state.pomoSec }),
    onAiState,
    onGitCommit,
    onStateChange,
    setMood,
    speakBubble,
    hideBubble,
    toLocalImageSrc,
    _setSleepDelay: (ms) => { sleepDelayMs = Math.max(10, Number(ms) || DEFAULT_SLEEP_MS); resetSleepTimer(); },
  };
})();
window.Pet = Pet;
