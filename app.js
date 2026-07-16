/* =============================================
   TaxiSplit — Application Logic
   ============================================= */

(function () {
    'use strict';

    // =============================================
    // State
    // =============================================
    const state = {
        departure: { name: '', lat: null, lng: null },
        stops: [],       // [{ id, name, lat, lng }]
        passengers: [],  // [{ id, name, stopId }]
        totalFare: 0,
        individualFares: {}, // { passengerId: fare }
        currentStep: 1,
        mapClickMode: null, // null | 'departure' | { type: 'stop', stopId }
    };

    let nextStopId = 1;
    let nextPassengerId = 1;

    // =============================================
    // Map
    // =============================================
    let map;
    let markers = [];
    let routeLines = [];
    const defaultCenter = [35.6812, 139.7671]; // Tokyo Station
    const defaultZoom = 13;

    function initMap() {
        map = L.map('map', {
            zoomControl: true,
            attributionControl: true,
        }).setView(defaultCenter, defaultZoom);

        L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
            attribution: '&copy; OpenStreetMap contributors',
            maxZoom: 19,
        }).addTo(map);

        // Delay invalidateSize to ensure container is visible
        setTimeout(() => map.invalidateSize(), 100);

        // Map click handler
        map.on('click', handleMapClick);

        // Try to get current location
        if (navigator.geolocation) {
            navigator.geolocation.getCurrentPosition(
                (position) => {
                    const { latitude, longitude } = position.coords;
                    map.setView([latitude, longitude], 15);
                },
                () => { /* Permission denied or error, keep default */ },
                { enableHighAccuracy: true, timeout: 5000 }
            );
        }
    }

    // =============================================
    // Map Click Handling
    // =============================================
    async function handleMapClick(e) {
        if (!state.mapClickMode) return;

        const { lat, lng } = e.latlng;
        const name = await reverseGeocode(lat, lng);

        if (state.mapClickMode === 'departure') {
            state.departure.name = name;
            state.departure.lat = lat;
            state.departure.lng = lng;
            document.getElementById('departure-input').value = name;
            setMapClickMode(null);
            updateMap();
            validateStep1();
        } else if (state.mapClickMode.type === 'stop') {
            const stop = state.stops.find(s => s.id === state.mapClickMode.stopId);
            if (stop) {
                stop.name = name;
                stop.lat = lat;
                stop.lng = lng;
                renderStops();
                updatePassengerDropdowns();
                setMapClickMode(null);
                updateMap();
                validateStep1();
            }
        }
    }

    async function reverseGeocode(lat, lng) {
        try {
            const url = `https://nominatim.openstreetmap.org/reverse?format=json&lat=${lat}&lon=${lng}&zoom=18&accept-language=ja`;
            const response = await fetch(url, { headers: { 'User-Agent': 'TaxiSplit/1.0' } });
            const data = await response.json();
            if (data.display_name) {
                return data.display_name.split(',')[0];
            }
        } catch (e) { /* fallback */ }
        return `${lat.toFixed(4)}, ${lng.toFixed(4)}`;
    }

    function setMapClickMode(mode) {
        state.mapClickMode = mode;
        const mapEl = document.getElementById('map');
        const indicator = document.getElementById('map-click-indicator');

        if (mode) {
            mapEl.style.cursor = 'crosshair';
            const label = mode === 'departure' ? '出発地' : `降車地`;
            indicator.textContent = `🖱️ 地図をクリックして${label}を設定`;
            indicator.classList.add('visible');
        } else {
            mapEl.style.cursor = '';
            indicator.classList.remove('visible');
        }
    }

    function clearMapObjects() {
        markers.forEach(m => map.removeLayer(m));
        markers = [];
        routeLines.forEach(r => map.removeLayer(r));
        routeLines = [];
    }

    function createCustomIcon(label, isDeparture) {
        const className = isDeparture ? 'custom-marker marker-departure' : 'custom-marker marker-stop';
        return L.divIcon({
            html: `<div class="${className}">${label}</div>`,
            iconSize: isDeparture ? [36, 36] : [32, 32],
            iconAnchor: isDeparture ? [18, 18] : [16, 16],
            className: '',
        });
    }

    function updateMap() {
        clearMapObjects();

        const points = [];

        // Departure marker
        if (state.departure.lat != null) {
            const marker = L.marker([state.departure.lat, state.departure.lng], {
                icon: createCustomIcon('出', true),
            }).addTo(map).bindPopup(`出発: ${state.departure.name}`);
            markers.push(marker);
            points.push([state.departure.lat, state.departure.lng]);
        }

        // Stop markers
        state.stops.forEach((stop, index) => {
            if (stop.lat != null) {
                const marker = L.marker([stop.lat, stop.lng], {
                    icon: createCustomIcon(String(index + 1), false),
                }).addTo(map).bindPopup(`降車${index + 1}: ${stop.name}`);
                markers.push(marker);
                points.push([stop.lat, stop.lng]);
            }
        });

        // Draw route lines
        if (points.length >= 2) {
            fetchAndDrawRoute(points);
        }

        // Fit bounds
        if (points.length > 0) {
            const bounds = L.latLngBounds(points);
            map.fitBounds(bounds, { padding: [40, 40], maxZoom: 15 });
        }
    }

    async function fetchAndDrawRoute(points) {
        // Build OSRM request
        const coords = points.map(p => `${p[1]},${p[0]}`).join(';');
        const url = `https://router.project-osrm.org/route/v1/driving/${coords}?overview=full&geometries=geojson`;

        try {
            const response = await fetch(url);
            const data = await response.json();
            if (data.code === 'Ok' && data.routes.length > 0) {
                const geojson = data.routes[0].geometry;
                const latLngs = geojson.coordinates.map(c => [c[1], c[0]]);
                const routeLine = L.polyline(latLngs, {
                    color: '#6366f1',
                    weight: 4,
                    opacity: 0.8,
                    dashArray: null,
                }).addTo(map);
                routeLines.push(routeLine);

                // Store route distances for auto-estimation
                if (data.routes[0].legs) {
                    state._routeLegs = data.routes[0].legs;
                }
            }
        } catch (e) {
            // Fallback: draw straight lines
            const routeLine = L.polyline(points, {
                color: '#6366f1',
                weight: 3,
                opacity: 0.6,
                dashArray: '8, 8',
            }).addTo(map);
            routeLines.push(routeLine);
        }
    }

    // =============================================
    // Geocoding (Nominatim / OpenStreetMap)
    // =============================================
    let geocodeTimeout = null;

    async function geocodeAddress(query) {
        if (!query || query.trim().length < 2) return [];
        const url = `https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(query)}&countrycodes=jp&limit=5&accept-language=ja`;
        try {
            const response = await fetch(url, {
                headers: { 'User-Agent': 'TaxiSplit/1.0' },
            });
            return await response.json();
        } catch (e) {
            return [];
        }
    }

    function showSuggestions(container, results, onSelect) {
        container.innerHTML = '';
        if (results.length === 0) {
            container.classList.remove('visible');
            return;
        }
        results.forEach(result => {
            const item = document.createElement('div');
            item.className = 'suggestion-item';
            item.textContent = result.display_name;
            item.addEventListener('click', () => {
                onSelect(result);
                container.classList.remove('visible');
            });
            container.appendChild(item);
        });
        container.classList.add('visible');
    }

    // =============================================
    // Stop Management
    // =============================================
    function addStop(name = '', lat = null, lng = null) {
        const stop = { id: nextStopId++, name, lat, lng };
        state.stops.push(stop);
        renderStops();
        updatePassengerDropdowns();
        validateStep1();
        return stop;
    }

    function removeStop(stopId) {
        state.stops = state.stops.filter(s => s.id !== stopId);
        // Clear passenger assignments to this stop
        state.passengers.forEach(p => {
            if (p.stopId === stopId) p.stopId = null;
        });
        renderStops();
        updatePassengerDropdowns();
        updateMap();
        validateStep1();
    }

    function renderStops() {
        const list = document.getElementById('stops-list');
        list.innerHTML = '';

        state.stops.forEach((stop, index) => {
            const item = document.createElement('div');
            item.className = 'stop-item';
            item.innerHTML = `
                <div class="stop-badge">${index + 1}</div>
                <input type="text" class="input-field stop-name-input" placeholder="降車地を入力" value="${escapeHtml(stop.name)}" data-stop-id="${stop.id}">
                <button class="btn btn-secondary btn-sm search-stop-btn" data-stop-id="${stop.id}" title="検索">🔍</button>
                <button class="btn btn-secondary btn-sm map-pick-stop-btn" data-stop-id="${stop.id}" title="地図で選択">📍</button>
                <button class="btn-icon remove-stop-btn" data-stop-id="${stop.id}" title="削除">✕</button>
            `;
            list.appendChild(item);

            // Suggestions container
            const suggestionsDiv = document.createElement('div');
            suggestionsDiv.className = 'suggestions-dropdown';
            suggestionsDiv.id = `stop-suggestions-${stop.id}`;
            list.appendChild(suggestionsDiv);
        });

        // Event listeners
        list.querySelectorAll('.remove-stop-btn').forEach(btn => {
            btn.addEventListener('click', () => removeStop(Number(btn.dataset.stopId)));
        });

        list.querySelectorAll('.search-stop-btn').forEach(btn => {
            btn.addEventListener('click', () => {
                const stopId = Number(btn.dataset.stopId);
                const input = list.querySelector(`.stop-name-input[data-stop-id="${stopId}"]`);
                searchStopLocation(stopId, input.value);
            });
        });

        list.querySelectorAll('.map-pick-stop-btn').forEach(btn => {
            btn.addEventListener('click', () => {
                const stopId = Number(btn.dataset.stopId);
                setMapClickMode({ type: 'stop', stopId });
                window.scrollTo({ top: 0, behavior: 'smooth' });
            });
        });

        list.querySelectorAll('.stop-name-input').forEach(input => {
            input.addEventListener('input', (e) => {
                const stopId = Number(input.dataset.stopId);
                const stop = state.stops.find(s => s.id === stopId);
                if (stop) {
                    stop.name = e.target.value;
                    stop.lat = null;
                    stop.lng = null;
                    updatePassengerDropdowns();
                    validateStep1();
                }
            });

            input.addEventListener('keydown', (e) => {
                if (e.key === 'Enter') {
                    const stopId = Number(input.dataset.stopId);
                    searchStopLocation(stopId, input.value);
                }
            });
        });
    }

    async function searchStopLocation(stopId, query) {
        const results = await geocodeAddress(query);
        const suggestionsDiv = document.getElementById(`stop-suggestions-${stopId}`);
        showSuggestions(suggestionsDiv, results, (result) => {
            const stop = state.stops.find(s => s.id === stopId);
            if (stop) {
                stop.name = result.display_name.split(',')[0];
                stop.lat = parseFloat(result.lat);
                stop.lng = parseFloat(result.lon);
                renderStops();
                updatePassengerDropdowns();
                updateMap();
                validateStep1();
            }
        });
    }

    // =============================================
    // Passenger Management
    // =============================================
    function addPassenger(name = '', stopId = null) {
        const passenger = { id: nextPassengerId++, name, stopId };
        state.passengers.push(passenger);
        renderPassengers();
        validateStep1();
        return passenger;
    }

    function removePassenger(passengerId) {
        state.passengers = state.passengers.filter(p => p.id !== passengerId);
        renderPassengers();
        validateStep1();
    }

    function renderPassengers() {
        const list = document.getElementById('passengers-list');
        list.innerHTML = '';

        state.passengers.forEach(passenger => {
            const item = document.createElement('div');
            item.className = 'passenger-item';

            let stopOptions = '<option value="">降車地を選択</option>';
            state.stops.forEach((stop, index) => {
                const displayName = stop.name || `降車地 ${index + 1}`;
                const selected = passenger.stopId === stop.id ? 'selected' : '';
                stopOptions += `<option value="${stop.id}" ${selected}>${displayName}</option>`;
            });

            item.innerHTML = `
                <input type="text" class="input-field passenger-name-input" placeholder="名前を入力" value="${escapeHtml(passenger.name)}" data-passenger-id="${passenger.id}">
                <select class="passenger-stop-select" data-passenger-id="${passenger.id}">
                    ${stopOptions}
                </select>
                <button class="btn-icon remove-passenger-btn" data-passenger-id="${passenger.id}" title="削除">✕</button>
            `;
            list.appendChild(item);
        });

        // Event listeners
        list.querySelectorAll('.remove-passenger-btn').forEach(btn => {
            btn.addEventListener('click', () => removePassenger(Number(btn.dataset.passengerId)));
        });

        list.querySelectorAll('.passenger-name-input').forEach(input => {
            input.addEventListener('input', (e) => {
                const pid = Number(input.dataset.passengerId);
                const p = state.passengers.find(p => p.id === pid);
                if (p) {
                    p.name = e.target.value;
                    validateStep1();
                }
            });
        });

        list.querySelectorAll('.passenger-stop-select').forEach(select => {
            select.addEventListener('change', (e) => {
                const pid = Number(select.dataset.passengerId);
                const p = state.passengers.find(p => p.id === pid);
                if (p) {
                    p.stopId = e.target.value ? Number(e.target.value) : null;
                    validateStep1();
                }
            });
        });
    }

    function updatePassengerDropdowns() {
        renderPassengers();
    }

    // =============================================
    // Departure
    // =============================================
    function setupDeparture() {
        const departureInput = document.getElementById('departure-input');
        const searchBtn = document.getElementById('search-departure-btn');
        const suggestionsDiv = document.getElementById('departure-suggestions');

        searchBtn.addEventListener('click', () => searchDeparture(departureInput.value));

        departureInput.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') {
                searchDeparture(departureInput.value);
            }
        });

        departureInput.addEventListener('input', () => {
            state.departure.name = departureInput.value;
            state.departure.lat = null;
            state.departure.lng = null;
            suggestionsDiv.classList.remove('visible');
            validateStep1();
        });

        async function searchDeparture(query) {
            const results = await geocodeAddress(query);
            showSuggestions(suggestionsDiv, results, (result) => {
                state.departure.name = result.display_name.split(',')[0];
                state.departure.lat = parseFloat(result.lat);
                state.departure.lng = parseFloat(result.lon);
                departureInput.value = state.departure.name;
                updateMap();
                validateStep1();
            });
        }
    }

    // =============================================
    // Validation
    // =============================================
    function validateStep1() {
        const btn = document.getElementById('to-step2-btn');
        const valid =
            state.departure.lat != null &&
            state.stops.length > 0 &&
            state.stops.every(s => s.lat != null && s.name.trim() !== '') &&
            state.passengers.length > 0 &&
            state.passengers.every(p => p.name.trim() !== '' && p.stopId != null);
        btn.disabled = !valid;
    }

    function validateStep2() {
        const btn = document.getElementById('calculate-btn');
        const totalFare = Number(document.getElementById('total-fare-input').value);
        const allFaresSet = state.passengers.every(p => {
            const fare = state.individualFares[p.id];
            return fare != null && fare > 0;
        });
        btn.disabled = !(totalFare > 0 && allFaresSet);
    }

    // =============================================
    // Step Navigation
    // =============================================
    function goToStep(stepNum) {
        // Update sections
        document.querySelectorAll('.step-section').forEach(s => s.classList.remove('active'));
        document.getElementById(`step${stepNum}`).classList.add('active');

        // Update progress bar
        document.querySelectorAll('.progress-step').forEach(s => {
            const sn = Number(s.dataset.step);
            s.classList.remove('active', 'completed');
            if (sn === stepNum) s.classList.add('active');
            else if (sn < stepNum) s.classList.add('completed');
        });

        document.querySelectorAll('.progress-line').forEach((line, index) => {
            line.classList.toggle('completed', index < stepNum - 1);
        });

        state.currentStep = stepNum;

        if (stepNum === 1) {
            setTimeout(() => map.invalidateSize(), 100);
        }

        // Scroll to top
        window.scrollTo({ top: 0, behavior: 'smooth' });
    }

    function setupStep2() {
        const list = document.getElementById('individual-fares-list');
        list.innerHTML = '';

        // Sort passengers by stop order
        const sortedPassengers = [...state.passengers].sort((a, b) => {
            const aIndex = state.stops.findIndex(s => s.id === a.stopId);
            const bIndex = state.stops.findIndex(s => s.id === b.stopId);
            return aIndex - bIndex;
        });

        sortedPassengers.forEach(passenger => {
            const stop = state.stops.find(s => s.id === passenger.stopId);
            const item = document.createElement('div');
            item.className = 'fare-item';
            item.innerHTML = `
                <div class="fare-item-info">
                    <div class="fare-item-name">${escapeHtml(passenger.name)}</div>
                    <div class="fare-item-route">${escapeHtml(state.departure.name)} → ${escapeHtml(stop ? stop.name : '?')}</div>
                </div>
                <div class="yen-input">
                    <span class="yen-symbol">¥</span>
                    <input type="number" class="input-field individual-fare-input" data-passenger-id="${passenger.id}" placeholder="0" min="0" step="10" value="${state.individualFares[passenger.id] || ''}">
                </div>
            `;
            list.appendChild(item);
        });

        // Event listeners
        list.querySelectorAll('.individual-fare-input').forEach(input => {
            input.addEventListener('input', () => {
                const pid = Number(input.dataset.passengerId);
                state.individualFares[pid] = Number(input.value) || 0;
                validateStep2();
            });
        });

        validateStep2();
    }

    // =============================================
    // Auto-Estimate (OSRM)
    // =============================================
    function setEstimateStatus(message, isError = false) {
        const status = document.getElementById('fare-estimate-status');
        status.textContent = message;
        status.style.color = isError ? 'var(--accent-danger)' : '';
    }

    async function autoEstimateFares({ overwrite = true } = {}) {
        const estimateBtn = document.getElementById('auto-estimate-btn');
        estimateBtn.disabled = true;
        estimateBtn.textContent = '⏳ 計算中...';
        setEstimateStatus('各降車地までのルートと所要時間から、想定料金を計算しています…');

        let estimatedCount = 0;
        let failedCount = 0;
        try {
            // 同じ降車地の乗車者は、1回のルート検索結果を共有する
            const stops = [...new Map(state.passengers.map(passenger => {
                const stop = state.stops.find(s => s.id === passenger.stopId);
                return [passenger.stopId, stop];
            })).values()].filter(stop => stop && stop.lat != null && state.departure.lat != null);

            const estimates = await Promise.all(stops.map(async stop => {
                const coords = `${state.departure.lng},${state.departure.lat};${stop.lng},${stop.lat}`;
                const url = `https://router.project-osrm.org/route/v1/driving/${coords}?overview=false`;
                try {
                    const response = await fetch(url);
                    const data = await response.json();
                    if (data.code === 'Ok' && data.routes.length > 0) {
                        const distanceKm = data.routes[0].distance / 1000;
                        return [stop.id, estimateTaxiFare(distanceKm, data.routes[0].duration)];
                    }
                } catch (e) {
                    // 手入力での利用は継続できるため、個別の失敗は後で案内する
                }
                return [stop.id, null];
            }));

            const faresByStop = new Map(estimates);
            state.passengers.forEach(passenger => {
                const estimatedFare = faresByStop.get(passenger.stopId);
                if (estimatedFare != null && (overwrite || !state.individualFares[passenger.id])) {
                    state.individualFares[passenger.id] = estimatedFare;
                    estimatedCount += 1;
                } else if (estimatedFare == null) {
                    failedCount += 1;
                }
            });

            // Update inputs
            document.querySelectorAll('.individual-fare-input').forEach(input => {
                const pid = Number(input.dataset.passengerId);
                if (state.individualFares[pid]) {
                    input.value = state.individualFares[pid];
                }
            });

            validateStep2();
        } catch (e) {
            failedCount = state.passengers.length;
        }

        estimateBtn.disabled = false;
        estimateBtn.textContent = '↻ 再計算';
        if (failedCount === 0) {
            setEstimateStatus(`${estimatedCount}人分の想定料金を自動入力しました。金額は必要に応じて調整できます。`);
        } else if (estimatedCount > 0) {
            setEstimateStatus(`${estimatedCount}人分を自動入力しました。取得できなかった地点は金額を手入力してください。`, true);
        } else {
            setEstimateStatus('想定料金を取得できませんでした。ネットワークを確認して再計算するか、金額を手入力してください。', true);
        }
    }

    function estimateTaxiFare(distanceKm, durationSeconds = 0) {
        // 東京23区の代表的な運賃を使った概算。渋滞時の時間加算も含める。
        // Initial fare: ¥500 for first 1.096km
        // Additional: ¥100 per 255m
        const initialDistance = 1.096;
        const initialFare = 500;
        const additionalRate = 100;
        const additionalDistance = 0.255;

        const distanceUnits = Math.max(0, Math.ceil((distanceKm - initialDistance) / additionalDistance));
        // 低速走行時の時間加算を概算。走行時間のうち時速10km未満相当を対象にする。
        const slowSeconds = Math.max(0, durationSeconds - (distanceKm / 10) * 3600);
        const timeUnits = Math.floor(slowSeconds / 95);
        return initialFare + (distanceUnits + timeUnits) * additionalRate;
    }

    // =============================================
    // Calculation (Proportional / 按分方式)
    // =============================================
    function calculate() {
        const totalFare = Number(document.getElementById('total-fare-input').value);

        // Sort passengers by stop order (first to last)
        const sortedPassengers = [...state.passengers].sort((a, b) => {
            const aIndex = state.stops.findIndex(s => s.id === a.stopId);
            const bIndex = state.stops.findIndex(s => s.id === b.stopId);
            return aIndex - bIndex;
        });

        // Individual fare total
        const individualTotal = sortedPassengers.reduce((sum, p) => sum + (state.individualFares[p.id] || 0), 0);

        // Total savings
        const totalSavings = individualTotal - totalFare;

        // Discount rate (same for everyone)
        const discountRate = individualTotal > 0 ? totalSavings / individualTotal : 0;

        // Calculate each person's payment proportionally (round up)
        const payments = sortedPassengers.map(p => {
            const individualFare = state.individualFares[p.id] || 0;
            const proportionalDiscount = individualFare * discountRate;
            const payment = Math.ceil(individualFare - proportionalDiscount);
            return {
                passenger: p,
                individualFare,
                payment,
                savings: individualFare - payment,
                discountRate,
            };
        });

        // Adjust for rounding: sum of payments might not equal totalFare
        const paymentSum = payments.reduce((sum, p) => sum + p.payment, 0);
        const roundingDiff = paymentSum - totalFare;

        // Last person absorbs the rounding difference
        if (roundingDiff !== 0 && payments.length > 0) {
            const lastPerson = payments[payments.length - 1];
            lastPerson.payment -= roundingDiff;
            lastPerson.savings = lastPerson.individualFare - lastPerson.payment;
        }

        // Render results
        renderResults(totalFare, individualTotal, totalSavings, discountRate, payments);
    }

    // =============================================
    // Render Results
    // =============================================
    function renderResults(totalFare, individualTotal, totalSavings, discountRate, payments) {
        document.getElementById('result-total-fare').textContent = `¥${totalFare.toLocaleString()}`;
        document.getElementById('result-individual-total').textContent = `¥${individualTotal.toLocaleString()}`;
        document.getElementById('result-total-savings').textContent = `¥${totalSavings.toLocaleString()}`;

        const list = document.getElementById('results-list');
        list.innerHTML = '';

        // Show discount rate
        const ratePercent = (discountRate * 100).toFixed(1);
        const rateInfo = document.createElement('p');
        rateInfo.className = 'hint-text';
        rateInfo.style.textAlign = 'center';
        rateInfo.style.marginBottom = '16px';
        rateInfo.innerHTML = `全員一律 <strong style="color: var(--accent-success); font-size: 1.1rem;">${ratePercent}%</strong> 割引`;
        list.appendChild(rateInfo);

        payments.forEach((item, index) => {
            const stop = state.stops.find(s => s.id === item.passenger.stopId);
            const isLast = index === payments.length - 1;
            const div = document.createElement('div');
            div.className = 'result-item';
            div.innerHTML = `
                <div class="result-item-header">
                    <div>
                        <span class="result-item-name">${escapeHtml(item.passenger.name)}</span>
                        ${isLast ? '<span class="result-badge">端数調整</span>' : ''}
                    </div>
                    <div class="result-item-fare">¥${item.payment.toLocaleString()}</div>
                </div>
                <div class="result-item-details">
                    <span>📍 ${escapeHtml(state.departure.name)} → ${escapeHtml(stop ? stop.name : '?')}</span>
                    <span>💰 個別: ¥${item.individualFare.toLocaleString()}</span>
                    <span>🎉 お得: ¥${item.savings.toLocaleString()}</span>
                </div>
            `;
            list.appendChild(div);
        });

        // Store for copy
        state._lastResults = { totalFare, individualTotal, totalSavings, discountRate, payments };
    }

    // =============================================
    // Copy Results
    // =============================================
    function copyResults() {
        if (!state._lastResults) return;

        const { totalFare, individualTotal, totalSavings, payments } = state._lastResults;

        const { discountRate } = state._lastResults;
        const ratePercent = (discountRate * 100).toFixed(1);

        let text = `🚕 TaxiSplit 割り勘結果\n`;
        text += `━━━━━━━━━━━━━━━━━━\n`;
        text += `実際の合計: ¥${totalFare.toLocaleString()}\n`;
        text += `個別合計:   ¥${individualTotal.toLocaleString()}\n`;
        text += `総節約額:   ¥${totalSavings.toLocaleString()}\n`;
        text += `全員一律:   ${ratePercent}% 割引\n`;
        text += `━━━━━━━━━━━━━━━━━━\n\n`;

        payments.forEach(item => {
            const stop = state.stops.find(s => s.id === item.passenger.stopId);
            text += `👤 ${item.passenger.name}\n`;
            text += `   支払額: ¥${item.payment.toLocaleString()}\n`;
            text += `   区間: ${state.departure.name} → ${stop ? stop.name : '?'}\n`;
            text += `   個別想定: ¥${item.individualFare.toLocaleString()} / お得額: ¥${item.savings.toLocaleString()}\n\n`;
        });

        navigator.clipboard.writeText(text).then(() => {
            showToast();
        }).catch(() => {
            // Fallback
            const textarea = document.createElement('textarea');
            textarea.value = text;
            document.body.appendChild(textarea);
            textarea.select();
            document.execCommand('copy');
            document.body.removeChild(textarea);
            showToast();
        });
    }

    function showToast() {
        const toast = document.getElementById('copy-toast');
        toast.classList.add('visible');
        setTimeout(() => toast.classList.remove('visible'), 2000);
    }

    // =============================================
    // Utilities
    // =============================================
    function escapeHtml(str) {
        const map = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;' };
        return String(str || '').replace(/[&<>"']/g, c => map[c]);
    }

    // =============================================
    // Close suggestions when clicking outside
    // =============================================
    document.addEventListener('click', (e) => {
        if (!e.target.closest('.suggestions-dropdown') &&
            !e.target.closest('.search-stop-btn') &&
            !e.target.closest('#search-departure-btn')) {
            document.querySelectorAll('.suggestions-dropdown').forEach(d => d.classList.remove('visible'));
        }
    });

    // =============================================
    // Event Bindings
    // =============================================
    function init() {
        initMap();
        setupDeparture();
        setupMapPickDeparture();

        // Add initial stops and passengers
        addStop();
        addPassenger();

        // Add stop button
        document.getElementById('add-stop-btn').addEventListener('click', () => addStop());

        // Add passenger button
        document.getElementById('add-passenger-btn').addEventListener('click', () => addPassenger());

        // Step 1 → Step 2
        document.getElementById('to-step2-btn').addEventListener('click', () => {
            setupStep2();
            goToStep(2);
            autoEstimateFares({ overwrite: false });
        });

        // Step 2 → Step 1
        document.getElementById('back-to-step1-btn').addEventListener('click', () => {
            goToStep(1);
        });

        // Auto estimate
        document.getElementById('auto-estimate-btn').addEventListener('click', () => autoEstimateFares({ overwrite: true }));

        // Total fare input
        document.getElementById('total-fare-input').addEventListener('input', validateStep2);

        // Calculate
        document.getElementById('calculate-btn').addEventListener('click', () => {
            calculate();
            goToStep(3);
        });

        // Copy
        document.getElementById('copy-result-btn').addEventListener('click', copyResults);

        // Restart
        document.getElementById('restart-btn').addEventListener('click', () => {
            // Reset state
            state.departure = { name: '', lat: null, lng: null };
            state.stops = [];
            state.passengers = [];
            state.totalFare = 0;
            state.individualFares = {};
            nextStopId = 1;
            nextPassengerId = 1;

            document.getElementById('departure-input').value = '';
            document.getElementById('total-fare-input').value = '';

            clearMapObjects();
            map.setView(defaultCenter, defaultZoom);
            setMapClickMode(null);

            addStop();
            addPassenger();

            goToStep(1);
        });
    }

    // =============================================
    // Map Pick for Departure
    // =============================================
    function setupMapPickDeparture() {
        const pickBtn = document.getElementById('map-pick-departure-btn');
        if (pickBtn) {
            pickBtn.addEventListener('click', () => {
                setMapClickMode('departure');
                window.scrollTo({ top: 0, behavior: 'smooth' });
            });
        }
    }

    // Start
    document.addEventListener('DOMContentLoaded', init);
})();
