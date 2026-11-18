document.addEventListener('DOMContentLoaded', function () {
  // --- 1. Live Glossary Search (Whole-Word Boundary) ---
  var glossarySearch = document.getElementById('glossarySearch');
  var glossaryNoResults = document.getElementById('glossaryNoResults');
  var glossaryStp = document.getElementById('glossaryStp');

  function filterGlossary() {
    if (!glossarySearch) return;
    var query = glossarySearch.value.trim();
    var cards = glossaryStp.querySelectorAll('.term-card');
    var cats = glossaryStp.querySelectorAll('.glossary-cat');
    var visibleCount = 0;

    if (!query) {
      cards.forEach(function (c) { c.classList.remove('hidden'); });
      cats.forEach(function (cat) { cat.classList.remove('hidden'); });
      if (glossaryNoResults) glossaryNoResults.classList.add('hidden');
      return;
    }

    var escaped = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    var regex = new RegExp('\\b' + escaped, 'i');

    cards.forEach(function (card) {
      var match = regex.test(card.textContent);
      card.classList.toggle('hidden', !match);
      if (match) visibleCount++;
    });

    cats.forEach(function (cat) {
      var next = cat.nextElementSibling;
      var hasVisible = false;
      while (next && !next.classList.contains('glossary-cat')) {
        if (next.classList.contains('term-card') && !next.classList.contains('hidden')) {
          hasVisible = true;
          break;
        }
        next = next.nextElementSibling;
      }
      cat.classList.toggle('hidden', !hasVisible);
    });

    if (glossaryNoResults) {
      glossaryNoResults.classList.toggle('hidden', visibleCount > 0);
    }
  }

  if (glossarySearch) {
    glossarySearch.addEventListener('input', filterGlossary);
  }

  // --- 2. RSTP Topology Data ---
  var switches = {
    SW1: { id: 'SW1', name: 'SW1 (Core-A)', mac: '0000.0000.1111', macVal: 1 },
    SW2: { id: 'SW2', name: 'SW2 (Dist-A)', mac: '0000.0000.2222', macVal: 2 },
    SW3: { id: 'SW3', name: 'SW3 (Dist-B)', mac: '0000.0000.3333', macVal: 3 },
    SW4: { id: 'SW4', name: 'SW4 (Access-1)', mac: '0000.0000.4444', macVal: 4 }
  };

  var links = [
    { id: 'L1', a: 'SW1', portA: 'Gi0/1', portANum: 1, b: 'SW2', portB: 'Gi0/1', portBNum: 1 },
    { id: 'L2', a: 'SW1', portA: 'Gi0/2', portANum: 2, b: 'SW3', portB: 'Gi0/1', portBNum: 1 },
    { id: 'L3', a: 'SW2', portA: 'Gi0/2', portANum: 2, b: 'SW3', portB: 'Gi0/2', portBNum: 2 },
    { id: 'L4', a: 'SW2', portA: 'Gi0/3', portANum: 3, b: 'SW4', portB: 'Gi0/1', portBNum: 1 },
    { id: 'L5', a: 'SW3', portA: 'Gi0/3', portANum: 3, b: 'SW4', portB: 'Gi0/2', portBNum: 2 }
  ];

  // Populate Priority Dropdowns (0 to 61440 in steps of 4096)
  Object.keys(switches).forEach(function (swId) {
    var sel = document.getElementById('prio-' + swId);
    for (var p = 0; p <= 61440; p += 4096) {
      var opt = document.createElement('option');
      opt.value = p;
      opt.textContent = p + (p === 32768 ? ' (Default)' : p === 24576 ? ' (Primary)' : '');
      if (p === 32768) opt.selected = true;
      sel.appendChild(opt);
    }
    sel.addEventListener('change', calculateRSTP);
  });

  links.forEach(function (lnk) {
    document.getElementById('cost-' + lnk.id).addEventListener('change', calculateRSTP);
  });

  // --- 3. RSTP 4-Step Tie-Breaker & Port Election Engine ---
  function compareBID(swA, swB) {
    if (swA.prio !== swB.prio) return swA.prio - swB.prio;
    return swA.macVal - swB.macVal;
  }

  function calculateRSTP() {
    var swIds = Object.keys(switches);

    // Read current priorities
    swIds.forEach(function (id) {
      switches[id].prio = parseInt(document.getElementById('prio-' + id).value, 10);
      switches[id].rootCost = Infinity;
      switches[id].rootPortLink = null;
      switches[id].parentSw = null;
      switches[id].parentPortNum = Infinity;
    });

    // Step 1: Elect Root Bridge (Lowest Priority, then Lowest MAC)
    var rootId = swIds.reduce(function (best, cur) {
      return compareBID(switches[cur], switches[best]) < 0 ? cur : best;
    }, swIds[0]);

    switches[rootId].rootCost = 0;

    // Active links map
    var activeLinks = links.map(function (lnk) {
      var c = parseInt(document.getElementById('cost-' + lnk.id).value, 10);
      return {
        id: lnk.id,
        a: lnk.a,
        portA: lnk.portA,
        portANum: lnk.portANum,
        b: lnk.b,
        portB: lnk.portB,
        portBNum: lnk.portBNum,
        cost: c,
        down: c >= 999999
      };
    });

    // Step 2: Shortest Path to Root + RSTP Tie-Breakers for Root Ports
    // Tie-breakers: 1) Lowest Root Path Cost, 2) Lowest Sender BID, 3) Lowest Sender Port ID
    for (var iter = 0; iter < 4; iter++) {
      activeLinks.forEach(function (lnk) {
        if (lnk.down) return;
        var endpoints = [
          { from: lnk.a, fromPortNum: lnk.portANum, to: lnk.b },
          { from: lnk.b, fromPortNum: lnk.portBNum, to: lnk.a }
        ];

        endpoints.forEach(function (ep) {
          if (ep.to === rootId || switches[ep.from].rootCost === Infinity) return;
          var candidateCost = switches[ep.from].rootCost + lnk.cost;
          var target = switches[ep.to];
          var sender = switches[ep.from];

          var isBetter = false;
          if (candidateCost < target.rootCost) {
            isBetter = true;
          } else if (candidateCost === target.rootCost && target.parentSw) {
            var bidDiff = compareBID(sender, switches[target.parentSw]);
            if (bidDiff < 0) isBetter = true;
            else if (bidDiff === 0 && ep.fromPortNum < target.parentPortNum) isBetter = true;
          }

          if (isBetter) {
            target.rootCost = candidateCost;
            target.rootPortLink = lnk.id;
            target.parentSw = ep.from;
            target.parentPortNum = ep.fromPortNum;
          }
        });
      });
    }

    // Update Switch Cards UI
    swIds.forEach(function (id) {
      var isRoot = id === rootId;
      document.getElementById('card-' + id).classList.toggle('is-root', isRoot);
      document.getElementById('crown-' + id).classList.toggle('hidden', !isRoot);
      var costText = switches[id].rootCost === Infinity ? 'Isolated (∞)' : switches[id].rootCost;
      document.getElementById('cost-' + id).textContent = costText;
    });

    // Step 3: Assign Port Roles (RP, DP, BLK) on every segment
    var blockedCount = 0;
    var downCount = 0;

    activeLinks.forEach(function (lnk) {
      var box = document.getElementById('box-' + lnk.id);
      var badgeA = document.getElementById('p-' + lnk.id + '-a');
      var badgeB = document.getElementById('p-' + lnk.id + '-b');
      box.classList.toggle('is-down', lnk.down);

      if (lnk.down) {
        downCount++;
        badgeA.className = 'port-badge badge-down';
        badgeA.textContent = lnk.portA + ': DOWN';
        badgeB.className = 'port-badge badge-down';
        badgeB.textContent = lnk.portB + ': DOWN';
        return;
      }

      var roleA = 'BLK';
      var roleB = 'BLK';

      // Check if either side uses this link as its Root Port (RP)
      if (switches[lnk.a].rootPortLink === lnk.id && switches[lnk.a].parentSw === lnk.b) {
        roleA = 'RP';
        roleB = 'DP';
      } else if (switches[lnk.b].rootPortLink === lnk.id && switches[lnk.b].parentSw === lnk.a) {
        roleB = 'RP';
        roleA = 'DP';
      } else {
        // Neither port is an RP: elect 1 Designated Port (DP) on the segment, other becomes Alternate (BLK)
        var swA = switches[lnk.a];
        var swB = switches[lnk.b];
        var aWinsDP = false;

        if (swA.rootCost !== swB.rootCost) {
          aWinsDP = swA.rootCost < swB.rootCost;
        } else {
          aWinsDP = compareBID(swA, swB) < 0;
        }

        if (aWinsDP) {
          roleA = 'DP';
          roleB = 'BLK';
        } else {
          roleB = 'DP';
          roleA = 'BLK';
        }
        blockedCount++;
      }

      badgeA.className = 'port-badge badge-' + roleA.toLowerCase();
      badgeA.textContent = lnk.portA + ': ' + roleA;
      badgeB.className = 'port-badge badge-' + roleB.toLowerCase();
      badgeB.textContent = lnk.portB + ': ' + roleB;
    });

    // Step 4: Render Live Election Summary Log
    var rootObj = switches[rootId];
    var log = document.getElementById('electionLog');
    log.innerHTML =
      '<strong>802.1w Convergence Summary</strong>' +
      '<ul>' +
      '<li><strong>Root Bridge:</strong> <code>' + rootObj.name + '</code> won with Priority <code>' + rootObj.prio + '</code> and MAC <code>' + rootObj.mac + '</code> (Root Path Cost = <code>0</code>).</li>' +
      '<li><strong>Loop-Free Topology:</strong> <code>' + blockedCount + '</code> Alternate port(s) placed in <strong>Discarding (BLK)</strong> state; <code>' + downCount + '</code> link(s) administratively cut.</li>' +
      '<li><strong>ENCOR Exam Tip:</strong> Notice that every non-root switch has at most <strong>one Root Port (RP)</strong>, and every active link segment has exactly <strong>one Designated Port (DP)</strong>.</li>' +
      '</ul>';
  }

  // Reset Button
  document.getElementById('resetBtn').addEventListener('click', function () {
    Object.keys(switches).forEach(function (id) {
      document.getElementById('prio-' + id).value = '32768';
    });
    links.forEach(function (lnk) {
      document.getElementById('cost-' + lnk.id).value = '4';
    });
    calculateRSTP();
  });

  // Close parent modal on Esc key when embedded in 4any1
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && window.parent !== window) {
      window.parent.postMessage('closeStpModal', '*');
    }
  });

  calculateRSTP();
});
