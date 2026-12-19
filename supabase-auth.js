(() => {
    const SUPABASE_URL = 'https://owwtrkdmrolewupbpqto.supabase.co';
    const SUPABASE_KEY = 'sb_publishable_Yxc-JO82_ygeDr29vbqtsQ_IMZhiVCD';
    const LOCAL_SESSION_KEY = 'chess_club_local_session_id';

    if (!window.supabase) {
        console.error('Supabase JS SDK not loaded');
        return;
    }

    const client = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);

    function getOrCreateLocalSessionId() {
        let id = localStorage.getItem(LOCAL_SESSION_KEY);
        if (!id) {
            id = (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`);
            localStorage.setItem(LOCAL_SESSION_KEY, id);
        }
        return id;
    }

    let realtimeChannel = null;
    let currentUser = null;
    let isSigningOutForConflict = false;

    function showToast(msg, isError = false) {
        const toast = document.getElementById('authToast');
        if (!toast) return;
        toast.textContent = msg;
        toast.style.borderColor = isError ? 'rgba(255, 100, 100, 0.5)' : 'rgba(160, 160, 255, 0.4)';
        toast.style.color = isError ? '#ff8888' : '#f5f5f7';
        toast.classList.add('show');
        clearTimeout(toast._timer);
        toast._timer = setTimeout(() => toast.classList.remove('show'), 4500);
    }

    function updateStatsUI(profile) {
        const userBar = document.getElementById('userBar');
        const guestBar = document.getElementById('guestBar');
        if (!profile) {
            if (userBar) userBar.style.display = 'none';
            if (guestBar) guestBar.style.display = 'flex';
            return;
        }
        if (guestBar) guestBar.style.display = 'none';
        if (userBar) userBar.style.display = 'flex';

        const wins = profile.wins || 0;
        const losses = profile.losses || 0;
        const draws = profile.draws || 0;
        const total = wins + losses + draws;
        const winRate = total > 0 ? ((wins / total) * 100).toFixed(1) : '0.0';

        document.getElementById('navUsername').textContent = profile.username || '棋手';
        document.getElementById('navWins').textContent = wins;
        document.getElementById('navLosses').textContent = losses;
        document.getElementById('navDraws').textContent = draws;
        document.getElementById('navWinRate').textContent = `${winRate}%`;
    }

    async function forceSignOutConflict() {
        if (isSigningOutForConflict) return;
        isSigningOutForConflict = true;
        cleanupRealtime();
        currentUser = null;
        await client.auth.signOut();
        updateStatsUI(null);
        if (typeof window.exitArena === 'function') window.exitArena();
        showToast('您的账号已在其他设备登录，当前会话已下线', true);
        isSigningOutForConflict = false;
    }

    function cleanupRealtime() {
        if (realtimeChannel) {
            client.removeChannel(realtimeChannel);
            realtimeChannel = null;
        }
    }

    function subscribeSessionWatch(userId, localSessionId) {
        cleanupRealtime();
        realtimeChannel = client
            .channel(`profile-session-${userId}`)
            .on(
                'postgres_changes',
                {
                    event: 'UPDATE',
                    schema: 'public',
                    table: 'profiles',
                    filter: `id=eq.${userId}`
                },
                (payload) => {
                    const updated = payload.new;
                    if (!updated) return;
                    if (updated.active_session_id && updated.active_session_id !== localSessionId) {
                        forceSignOutConflict();
                    } else {
                        updateStatsUI(updated);
                    }
                }
            )
            .subscribe();
    }

    async function claimAndLoadProfile(user, isFreshLogin = false) {
        const localSessionId = getOrCreateLocalSessionId();

        if (isFreshLogin) {
            const { data: updated, error } = await client
                .from('profiles')
                .update({ active_session_id: localSessionId, updated_at: new Date().toISOString() })
                .eq('id', user.id)
                .select()
                .single();

            if (error) {
                console.error('Failed to claim session:', error);
                return;
            }
            updateStatsUI(updated);
            subscribeSessionWatch(user.id, localSessionId);
            return;
        }

        const { data: profile, error } = await client
            .from('profiles')
            .select('*')
            .eq('id', user.id)
            .single();

        if (error || !profile) {
            console.error('Failed to load profile:', error);
            return;
        }

        if (profile.active_session_id && profile.active_session_id !== localSessionId) {
            await forceSignOutConflict();
            return;
        }

        if (!profile.active_session_id) {
            await client
                .from('profiles')
                .update({ active_session_id: localSessionId })
                .eq('id', user.id);
        }

        updateStatsUI(profile);
        subscribeSessionWatch(user.id, localSessionId);
    }

    async function handleAuthSubmit(e) {
        e.preventDefault();
        const mode = document.getElementById('authModal').dataset.mode || 'login';
        const email = document.getElementById('authEmail').value.trim();
        const password = document.getElementById('authPassword').value;
        const username = document.getElementById('authUsername').value.trim();
        const errEl = document.getElementById('authError');
        const submitBtn = document.getElementById('authSubmitBtn');

        errEl.style.display = 'none';
        submitBtn.disabled = true;

        try {
            if (mode === 'register') {
                if (!username) throw new Error('请输入用户名');
                const { data, error } = await client.auth.signUp({
                    email,
                    password,
                    options: { data: { username } }
                });
                if (error) throw error;
                if (data.session && data.user) {
                    currentUser = data.user;
                    await claimAndLoadProfile(data.user, true);
                    closeAuthModal();
                    showToast('注册成功，已自动登录');
                } else {
                    closeAuthModal();
                    showToast('注册成功！请查收验证邮件后再登录');
                }
            } else {
                const { data, error } = await client.auth.signInWithPassword({ email, password });
                if (error) throw error;
                currentUser = data.user;
                await claimAndLoadProfile(data.user, true);
                closeAuthModal();
                showToast('登录成功');
            }
        } catch (err) {
            errEl.textContent = err.message || '操作失败，请重试';
            errEl.style.display = 'block';
        } finally {
            submitBtn.disabled = false;
        }
    }

    async function signOut() {
        cleanupRealtime();
        currentUser = null;
        await client.auth.signOut();
        updateStatsUI(null);
        if (typeof window.exitArena === 'function') window.exitArena();
        showToast('已退出登录');
    }

    async function recordMatch(game, result) {
        if (!currentUser) return null;
        if (!['win', 'loss', 'draw'].includes(result)) return null;

        const { data, error } = await client.rpc('record_match_result', {
            p_game: game,
            p_result: result
        });
        if (error) {
            console.error('Failed to record match:', error);
            return null;
        }
        const { data: profile } = await client
            .from('profiles')
            .select('*')
            .eq('id', currentUser.id)
            .single();
        if (profile) updateStatsUI(profile);
        return data;
    }

    function openAuthModal(mode = 'login') {
        const modal = document.getElementById('authModal');
        modal.dataset.mode = mode;
        document.getElementById('authTitle').textContent = mode === 'register' ? '注册账号' : '登录 Chess Club';
        document.getElementById('authSubmitBtn').textContent = mode === 'register' ? '注册' : '登录';
        document.getElementById('usernameGroup').style.display = mode === 'register' ? 'block' : 'none';
        document.getElementById('authToggleText').innerHTML = mode === 'register'
            ? '已有账号？<a href="#" onclick="ChessClubAuth.openAuthModal(\'login\');return false;">立即登录</a>'
            : '还没有账号？<a href="#" onclick="ChessClubAuth.openAuthModal(\'register\');return false;">立即注册</a>';
        document.getElementById('authError').style.display = 'none';
        modal.classList.add('active');
    }

    function closeAuthModal() {
        document.getElementById('authModal').classList.remove('active');
    }

    // Listen for match results posted from game iframes
    window.addEventListener('message', (event) => {
        if (event.data && event.data.type === 'CHESS_CLUB_MATCH_RESULT') {
            recordMatch(event.data.game || 'unknown', event.data.result);
        }
    });

    async function init() {
        const form = document.getElementById('authForm');
        if (form) form.addEventListener('submit', handleAuthSubmit);

        const { data: { session } } = await client.auth.getSession();
        if (session && session.user) {
            currentUser = session.user;
            await claimAndLoadProfile(session.user, false);
        } else {
            updateStatsUI(null);
        }
    }

    window.ChessClubAuth = {
        openAuthModal,
        closeAuthModal,
        signOut,
        recordMatch,
        isAuthenticated: () => Boolean(currentUser),
        showToast
    };

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }
})();
