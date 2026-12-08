import { supabase, getKSTDateString, formatTime, writeAuditLog } from './supabase-client.js';

// 기본 배차시간표 기준 가장 가까운 이용 가능한 출발시각 자동 계산
export async function calculateNextDeparture(routeNo, direction) {
  const { data: tt } = await supabase
    .from('route_timetables')
    .select('*')
    .eq('route_no', routeNo)
    .eq('direction', direction)
    .single();

  if (!tt || !tt.is_active) {
    throw new Error(`${routeNo}은(는) 현재 운행하지 않는 노선입니다.`);
  }

  const minutesList = [...tt.minutes_list].map(Number).sort((a, b) => a - b);
  if (minutesList.length === 0) {
    throw new Error('등록된 기본 배차시간표가 없습니다.');
  }

  // 현재 시간 기준 오늘 활성/예정 배차 조회 (중복 시간대 방지용)
  const today = getKSTDateString();
  const { data: existing } = await supabase
    .from('dispatches')
    .select('departure_time')
    .eq('operation_date', today)
    .eq('route_no', routeNo)
    .eq('direction', direction)
    .in('status', ['active', 'completed']);

  const occupiedTimestamps = new Set(
    (existing || []).map((d) => new Date(d.departure_time).setSeconds(0, 0))
  );

  // 현재 KST 시각부터 최대 24시간 내 가장 가까운 가용 슬롯 탐색
  const now = new Date();
  const base = new Date(now);
  base.setSeconds(0, 0);

  for (let hourOffset = 0; hourOffset < 24; hourOffset++) {
    const candidateHour = new Date(base.getTime() + hourOffset * 3600 * 1000);
    // KST 기준 시(hour) 추출
    const kstHour = Number(
      candidateHour.toLocaleTimeString('en-US', {
        timeZone: 'Asia/Seoul',
        hour: '2-digit',
        hour12: false
      })
    );

    for (const min of minutesList) {
      // KST 기준 정확한 Date 생성
      const dateStr = getKSTDateString(candidateHour);
      const hh = String(kstHour % 24).padStart(2, '0');
      const mm = String(min).padStart(2, '0');
      const slotDate = new Date(`${dateStr}T${hh}:${mm}:00+09:00`);

      // 현재 시각보다 최소 1분 전 이후이면서 중복되지 않은 시간대
      if (slotDate.getTime() >= now.getTime() - 60 * 1000) {
        const key = slotDate.setSeconds(0, 0);
        if (!occupiedTimestamps.has(key)) {
          return slotDate.toISOString();
        }
      }
    }
  }

  throw new Error('배정 가능한 시간대를 찾을 수 없습니다.');
}

// 배차 등록 실행
export async function registerDispatch({ emp, sessionId, routeNo, direction, vehicleNo }) {
  if (emp.status === 'resigned') {
    throw new Error('퇴사 처리된 사원은 신규 배차를 등록할 수 없습니다.');
  }
  if (routeNo === '102번') {
    throw new Error('102번 노선은 폐지되어 배차할 수 없습니다.');
  }

  const departureTime = await calculateNextDeparture(routeNo, direction);
  const today = getKSTDateString();

  const { data: created, error } = await supabase
    .from('dispatches')
    .insert({
      emp_code: emp.emp_code,
      session_id: sessionId,
      operation_date: today,
      route_no: routeNo,
      direction,
      vehicle_no: vehicleNo.trim(),
      departure_time: departureTime,
      status: 'active',
      registered_by: `${emp.name}(${emp.emp_code})`
    })
    .select()
    .single();

  if (error) throw error;

  await supabase.from('dispatch_logs').insert({
    dispatch_id: created.id,
    emp_code: emp.emp_code,
    emp_name: emp.name,
    route_no: routeNo,
    direction,
    vehicle_no: vehicleNo.trim(),
    action_type: 'REGISTER',
    before_info: '-',
    after_info: `${routeNo} ${direction} / 차량 ${vehicleNo} / 출발 ${formatTime(departureTime)}`,
    reason: '신규 배차 등록',
    actor_name: emp.name
  });

  await writeAuditLog(
    emp.emp_code,
    emp.name,
    '배차관리',
    '배차 등록',
    `${routeNo} ${direction} (${vehicleNo}) - 출발 ${formatTime(departureTime)}`
  );

  return created;
}

// 배차 변경 또는 취소
export async function modifyOrCancelDispatch({ dispatch, actorName, actorCode, mode, newDepartureHHMM, reason }) {
  if (!reason || !reason.trim()) {
    throw new Error('변경 또는 취소 사유를 반드시 입력해야 합니다.');
  }

  if (mode === 'CANCEL') {
    const { error } = await supabase
      .from('dispatches')
      .update({ status: 'canceled', updated_at: new Date().toISOString() })
      .eq('id', dispatch.id);

    if (error) throw error;

    await supabase.from('dispatch_logs').insert({
      dispatch_id: dispatch.id,
      emp_code: dispatch.emp_code,
      emp_name: actorName,
      route_no: dispatch.route_no,
      direction: dispatch.direction,
      vehicle_no: dispatch.vehicle_no,
      action_type: 'CANCEL',
      before_info: `${dispatch.route_no} ${dispatch.direction} (${formatTime(dispatch.departure_time)})`,
      after_info: '배차 취소됨',
      reason: reason.trim(),
      actor_name: actorName
    });

    await writeAuditLog(actorCode, actorName, '배차관리', '배차 취소', `ID:${dispatch.id} / 사유: ${reason}`);
  } else if (mode === 'CHANGE') {
    if (!newDepartureHHMM) throw new Error('변경할 출발시각을 입력하세요.');
    const newIso = `${dispatch.operation_date}T${newDepartureHHMM}:00+09:00`;

    // 동일 시간대 중복 확인
    const { data: dup } = await supabase
      .from('dispatches')
      .select('id')
      .eq('operation_date', dispatch.operation_date)
      .eq('route_no', dispatch.route_no)
      .eq('direction', dispatch.direction)
      .eq('departure_time', new Date(newIso).toISOString())
      .neq('id', dispatch.id)
      .in('status', ['active', 'completed']);

    if (dup && dup.length > 0) {
      throw new Error('해당 출발시각에 이미 다른 배차가 존재합니다.');
    }

    const oldTimeStr = formatTime(dispatch.departure_time);
    const { error } = await supabase
      .from('dispatches')
      .update({
        departure_time: new Date(newIso).toISOString(),
        updated_at: new Date().toISOString()
      })
      .eq('id', dispatch.id);

    if (error) throw error;

    await supabase.from('dispatch_logs').insert({
      dispatch_id: dispatch.id,
      emp_code: dispatch.emp_code,
      emp_name: actorName,
      route_no: dispatch.route_no,
      direction: dispatch.direction,
      vehicle_no: dispatch.vehicle_no,
      action_type: 'CHANGE',
      before_info: `출발시각 ${oldTimeStr}`,
      after_info: `출발시각 ${newDepartureHHMM}`,
      reason: reason.trim(),
      actor_name: actorName
    });

    await writeAuditLog(
      actorCode,
      actorName,
      '배차관리',
      '배차 시각 변경',
      `ID:${dispatch.id} (${oldTimeStr} -> ${newDepartureHHMM}) / 사유: ${reason}`
    );
  }
}

// 운행종료 처리 및 왕복(1탕) 자동 매칭 계산
export async function completeDispatchTrip(dispatch, emp) {
  if (dispatch.status !== 'active') {
    throw new Error('이미 종료되었거나 만료된 운행입니다.');
  }

  const nowIso = new Date().toISOString();

  // 1. 해당 편도 운행 종료 처리
  const { error: upErr } = await supabase
    .from('dispatches')
    .update({
      status: 'completed',
      completed_at: nowIso,
      updated_at: nowIso
    })
    .eq('id', dispatch.id);

  if (upErr) throw upErr;

  await supabase.from('dispatch_logs').insert({
    dispatch_id: dispatch.id,
    emp_code: emp.emp_code,
    emp_name: emp.name,
    route_no: dispatch.route_no,
    direction: dispatch.direction,
    vehicle_no: dispatch.vehicle_no,
    action_type: 'COMPLETE',
    before_info: '운행중',
    after_info: `운행종료 (${formatTime(nowIso)})`,
    reason: '정상 운행종료',
    actor_name: emp.name
  });

  // 2. 왕복 연결 확인 (동일 사원 + 동일 노선 + 동일 차량 + 미매칭 완료건 + 반대 방면)
  const oppositeDir = dispatch.direction === '월송 방면' ? '삼산 방면' : '월송 방면';
  const { data: candidates } = await supabase
    .from('dispatches')
    .select('*')
    .eq('emp_code', emp.emp_code)
    .eq('route_no', dispatch.route_no)
    .eq('vehicle_no', dispatch.vehicle_no)
    .eq('direction', oppositeDir)
    .eq('status', 'completed')
    .eq('is_paired', false)
    .neq('id', dispatch.id)
    .order('departure_time', { ascending: true })
    .limit(1);

  let roundTripCreated = false;

  if (candidates && candidates.length > 0) {
    const partner = candidates[0];

    // 중복 집계 방지를 위해 양쪽 편도 운행 모두 is_paired = true 연결
    await supabase
      .from('dispatches')
      .update({ is_paired: true, paired_dispatch_id: partner.id })
      .eq('id', dispatch.id);

    await supabase
      .from('dispatches')
      .update({ is_paired: true, paired_dispatch_id: dispatch.id })
      .eq('id', partner.id);

    // 현재 열린 정산기간 조회
    const { data: period } = await supabase
      .from('settlement_periods')
      .select('id')
      .eq('status', 'open')
      .order('id', { ascending: false })
      .limit(1)
      .single();

    await supabase.from('round_trips').insert({
      period_id: period?.id || null,
      session_id: dispatch.session_id,
      emp_code: emp.emp_code,
      work_date: dispatch.operation_date,
      route_no: dispatch.route_no,
      vehicle_no: dispatch.vehicle_no,
      outbound_dispatch_id: partner.id,
      inbound_dispatch_id: dispatch.id
    });

    // 사원 누적 탕수 +1 및 현재 근무 세션 탕수 +1 갱신
    await supabase
      .from('employees')
      .update({ monthly_trips: (emp.monthly_trips || 0) + 1 })
      .eq('emp_code', emp.emp_code);

    if (dispatch.session_id) {
      const { data: sess } = await supabase
        .from('attendance_sessions')
        .select('session_trips')
        .eq('id', dispatch.session_id)
        .single();

      if (sess) {
        await supabase
          .from('attendance_sessions')
          .update({ session_trips: (sess.session_trips || 0) + 1 })
          .eq('id', dispatch.session_id);
      }
    }

    roundTripCreated = true;
    await writeAuditLog(
      emp.emp_code,
      emp.name,
      '운행실적',
      '왕복 1탕 인정',
      `${dispatch.route_no} (${dispatch.vehicle_no}) 왕복 연결 완료`
    );
  }

  return { roundTripCreated };
}