/**
 * 手机号登录页（对应 `docs/design/b5126bf8f3f4403d8cba1f461f662368.html`）。
 *
 * 两道滑块都是弹层而非常驻控件：官方就是这么做的，而且常驻会让易盾 SDK 在用户
 * 还没到那一步时就先采集一次指纹。稿中的安全校验条因此只作状态说明。
 */
import { useEffect, useRef, useState } from 'react';
import type * as React from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
  type TextInputInstance,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { LoginFlow } from '@xpeng/protocol/src/session';
import { sessionStore } from '../../core/session';
import { usePalette, useScheme } from '../../core/theme';
import { Keycap } from '../components';
import { Icon } from '../icons';
import { CaptchaModal } from '../SliderCaptcha';

const SMS_CODE_LEN = 4;

type Stage = 'phone' | 'code';

export function LoginScreen(): React.JSX.Element {
  const insets = useSafeAreaInsets();
  const palette = usePalette();
  const scheme = useScheme();
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [stage, setStage] = useState<Stage>('phone');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [pending, setPending] = useState<null | 'sending' | 'verifying' | 'signing'>(null);
  const busy = pending !== null;
  const [cooldownUntil, setCooldownUntil] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  const countdown = cooldownUntil > now ? Math.ceil((cooldownUntil - now) / 1000) : 0;
  const [captcha, setCaptcha] = useState<'sms' | 'login' | null>(null);
  const flow = useRef<LoginFlow | null>(null);
  const phoneInput = useRef<TextInputInstance>(null);
  const codeInput = useRef<TextInputInstance>(null);
  const placeholderColor = palette['on-surface-variant'];

  useEffect(() => {
    if (cooldownUntil <= Date.now()) return;
    const timer = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(timer);
  }, [cooldownUntil]);

  useEffect(() => {
    if (stage === 'code') codeInput.current?.focus();
  }, [stage]);

  const phoneReady = phone.length === 11;

  function requestCode() {
    if (!phoneReady) {
      setError('请先填写 11 位手机号');
      return;
    }
    setError('');
    setMessage('');
    setCaptcha('sms');
  }

  async function onSmsSlider(validate: string) {
    setCaptcha(null);
    setPending('sending');
    setError('');
    setMessage('');
    try {
      flow.current = new LoginFlow(sessionStore.api, sessionStore.deviceId);
      const step = await flow.current.startWithSlider(validate, phone);
      setStage('code');
      setCooldownUntil(Date.now() + 60_000);
      setNow(Date.now());
      setMessage(step.message ?? '验证码已发送');
    } catch (e) {
      setError(describe(e));
    } finally {
      setPending(null);
    }
  }

  async function submitCode(value: string) {
    if (!flow.current || busy) return;
    setPending('verifying');
    setError('');
    try {
      await flow.current.submitCode(value);
      setMessage('验证码通过');
      setCaptcha('login');
    } catch (e) {
      setError(describe(e));
    } finally {
      setPending(null);
    }
  }

  async function onLoginSlider(validate: string) {
    setCaptcha(null);
    if (!flow.current) return;
    setPending('signing');
    setError('');
    setMessage('');
    try {
      const session = await flow.current.finishWithSlider(validate);
      await sessionStore.adopt(session);
    } catch (e) {
      setError(describe(e));
      setPending(null);
    }
  }

  function onChangePhone(next: string) {
    setPhone(next);
    setError('');
    if (next !== phone) {
      setCooldownUntil(0);
      setStage('phone');
      setCode('');
      flow.current = null;
    }
  }

  function pressLogin() {
    if (busy) return;
    if (stage === 'code' && flow.current) {
      if (code.length === SMS_CODE_LEN) void submitCode(code);
      else codeInput.current?.focus();
      return;
    }
    if (countdown > 0) return;
    requestCode();
  }

  const codeDisabled = countdown > 0 || busy || !phoneReady;

  return (
    <KeyboardAvoidingView
      className="flex-1 bg-background"
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      style={{ paddingBottom: insets.bottom }}>
      <ScrollView
        className="flex-1"
        contentContainerClassName="px-6 pt-8 pb-6 flex-grow justify-between"
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}>
        <View>
          <View className="flex-row items-center justify-between mb-2">
            <Text className="text-[10px] font-label text-on-surface-variant tracking-widest">
              XPENG // VEHICLE CONTROL
            </Text>
            <View className="w-1.5 h-1.5 rounded-full bg-secondary-fixed" />
          </View>
          <Text className="text-[28px] font-headline font-bold text-primary tracking-tight leading-tight">
            小鹏友
          </Text>
          <View className="w-full border-b border-ink my-4" />
          <Text className="text-[14px] font-body text-on-surface-variant">
            使用小鹏账号手机号安全登录
          </Text>
        </View>

        <View className="gap-5 my-auto py-8">
          <View className="gap-2">
            <Text className="text-[11px] font-label text-on-surface">手机号</Text>
            <Pressable
              onPress={() => phoneInput.current?.focus()}
              accessible={false}
              focusable={false}
              className="w-full h-12 bg-inset border border-ink rounded px-4 flex-row items-center">
              <Text className="text-[13px] font-label text-on-surface">+86</Text>
              <View className="w-px h-5 bg-outline-variant mx-3" />
              <TextInput
                ref={phoneInput}
                value={phone}
                onChangeText={onChangePhone}
                editable={!busy}
                keyboardType="phone-pad"
                maxLength={11}
                placeholder="请输入 11 位手机号"
                placeholderTextColor={placeholderColor}
                className="flex-1 h-full text-[13px] font-label text-on-surface"
                style={{ paddingVertical: 0, includeFontPadding: false, textAlignVertical: 'center' }}
              />
            </Pressable>
          </View>

          <View className="gap-2">
            <Text className="text-[11px] font-label text-on-surface">短信验证码（4 位）</Text>
            <View className="flex-row items-stretch gap-2">
              <TextInput
                ref={codeInput}
                value={code}
                onChangeText={(value) => {
                  setCode(value);
                  setError('');
                  if (value.length === SMS_CODE_LEN) void submitCode(value);
                }}
                editable={stage === 'code' && !busy}
                keyboardType="number-pad"
                maxLength={SMS_CODE_LEN}
                placeholder="4 位验证码"
                placeholderTextColor={placeholderColor}
                className="flex-1 min-w-0 min-h-[48px] bg-inset border border-ink rounded px-4 text-[13px] font-label text-on-surface tracking-widest"
                style={{ paddingVertical: 0, includeFontPadding: false, textAlignVertical: 'center' }}
              />
              <Keycap
                onPress={codeDisabled ? undefined : requestCode}
                disabled={codeDisabled}
                accessibilityLabel="获取验证码"
                className="shrink-0 min-h-[48px] px-4 rounded bg-surface-container-low items-center justify-center">
                <Text className="text-[11px] font-label text-on-surface">
                  {countdown > 0 ? `${countdown}s 后重发` : stage === 'code' ? '重新获取' : '获取验证码'}
                </Text>
              </Keycap>
            </View>
          </View>

          <View className="flex-row items-start gap-2 p-4 bg-inset border border-outline-variant rounded">
            <Text className="text-[16px] font-icon text-on-surface-variant">{Icon.shield}</Text>
            <Text className="flex-1 text-[12px] font-body text-on-surface-variant">
              安全校验：获取验证码与登录时弹出滑块验证
            </Text>
          </View>

          {message ? (
            <Text className="text-[11px] font-body text-secondary">{message}</Text>
          ) : null}
          {error ? (
            <Text className="text-[11px] font-body text-error">{error}</Text>
          ) : null}
        </View>

        <View className="gap-4 pb-1">
          <Keycap
            onPress={pressLogin}
            disabled={busy}
            accessibilityLabel="登录"
            className="w-full min-h-[52px] py-4 rounded bg-primary items-center justify-center">
            <Text className="text-[15px] font-label text-on-primary text-center">登录</Text>
          </Keycap>
          <Text className="text-[10px] font-label text-on-surface-variant text-center">
            凭据仅存于本机 · 不经第三方服务器
          </Text>
        </View>
      </ScrollView>

      <CaptchaModal
        visible={captcha !== null}
        scheme={scheme}
        onValidated={captcha === 'sms' ? onSmsSlider : onLoginSlider}
        onError={() => setError('滑块验证未通过，请再拖一次')}
        onCancel={() => setCaptcha(null)}
      />
    </KeyboardAvoidingView>
  );
}

function describe(e: unknown): string {
  const raw = e instanceof Error ? e.message : String(e);
  if (/票据只能用一次|未通过/.test(raw)) return '滑块验证未通过，请重新获取验证码再试';
  if (/12040102/.test(raw)) return '验证码不正确或已过期';
  if (/网络|timeout|Failed to fetch|socket/i.test(raw)) return '网络异常，请检查连接后重试';
  return raw;
}
