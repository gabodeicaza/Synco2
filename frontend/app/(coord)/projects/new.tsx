import React, { useRef, useState } from 'react';
import {
  View, StyleSheet, ScrollView, KeyboardAvoidingView, Platform,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import { Button } from '@/src/components/Button';
import { ScreenHeader } from '@/src/components/ScreenHeader';
import { api } from '@/src/api';
import { COLOR_IDENTIDAD_DEFECTO, colors, spacing } from '@/src/theme';
import { t } from '@/src/i18n';
import { ColorInput } from '@/src/components/ColorInput';
import { FormField } from '@/src/components/FormField';
import { InlineError } from '@/src/components/InlineError';
import { InlineWarning } from '@/src/components/InlineWarning';
import { SelectorTipoObra } from '@/src/components/SelectorTipoObra';
import { Marca, MARCA_DEFECTO, SelectorMarca } from '@/src/components/SelectorMarca';
import { TIPO_OBRA_DEFECTO, TipoObraElegible } from '@/src/utils/tipoObraModulos';
import { useEnvio } from '@/src/hooks/useEnvio';
import { useFormErrors } from '@/src/hooks/useFormErrors';
import { errorDeColor, normalizarColorHex } from '@/src/utils/color';
import { showToast } from '@/src/utils/toast';
import { dmyAIso } from '@/src/utils/fecha';

type Campo =
  | 'nombre' | 'fechaInicio' | 'fechaTermino' | 'colorInstitucional' | 'colorTema';

// Los dos colores nacen prellenados con el mismo color de identidad: se comportan igual (P-03).
const FORMULARIO_VACIO = {
  nombre: '', constructora: '', contrato: '', objeto: '', cliente: '',
  colorTema: COLOR_IDENTIDAD_DEFECTO, colorInstitucional: COLOR_IDENTIDAD_DEFECTO,
  fechaInicio: '', fechaTermino: '', descripcion: '',
};

export default function NewProjectScreen() {
  const insets = useSafeAreaInsets();
  const scrollRef = useRef<ScrollView>(null);
  const { errores, errorGeneral, ponerTodos, limpiarTodo, alCambiar, errorDeGuardado } = useFormErrors<Campo>();
  const { guardando, ejecutar } = useEnvio();
  const [f, setF] = useState(FORMULARIO_VACIO);
  const [tipoObra, setTipoObra] = useState<TipoObraElegible>(TIPO_OBRA_DEFECTO);
  const [marca, setMarca] = useState<Marca>(MARCA_DEFECTO);

  const poner = <K extends keyof typeof FORMULARIO_VACIO>(k: K) => (v: string) => setF((prev) => ({ ...prev, [k]: v }));

  function reiniciar() {
    setF(FORMULARIO_VACIO);
    setTipoObra(TIPO_OBRA_DEFECTO);
    setMarca(MARCA_DEFECTO);
    limpiarTodo();
    scrollRef.current?.scrollTo?.({ y: 0, animated: false });
  }

  function validar(): boolean {
    const e: Partial<Record<Campo, string>> = {};
    if (!f.nombre.trim()) e.nombre = t('proyectoForm.errores.nombreObligatorio');
    // Se captura DD-MM-AAAA; se compara en ISO (AAAA-MM-DD).
    const ini = dmyAIso(f.fechaInicio) ?? '';
    const fin = dmyAIso(f.fechaTermino) ?? '';
    if (f.fechaInicio.trim() && !ini) e.fechaInicio = t('proyectoForm.errores.fechaInvalida');
    if (f.fechaTermino.trim() && !fin) e.fechaTermino = t('proyectoForm.errores.fechaInvalida');
    if (!e.fechaInicio && !e.fechaTermino && ini && fin && fin < ini) e.fechaTermino = t('proyectoForm.errores.terminoAnterior');
    e.colorInstitucional = errorDeColor(f.colorInstitucional) ?? undefined;
    e.colorTema = errorDeColor(f.colorTema) ?? undefined;
    return !ponerTodos(e);
  }

  async function onCreate() {
    if (!validar()) return;
    await ejecutar(async () => {
      try {
        const p = await api.createProject({
          name: f.nombre.trim(),
          constructora: f.constructora.trim(),
          contract_number: f.contrato.trim(),
          objeto_contrato: f.objeto.trim() || null,
          cliente_principal: f.cliente.trim() || null,
          color_tema: normalizarColorHex(f.colorTema),
          color_institucional: normalizarColorHex(f.colorInstitucional),
          start_date: dmyAIso(f.fechaInicio),
          end_date: dmyAIso(f.fechaTermino),
          description: f.descripcion.trim() || null,
          tipo_obra: tipoObra,
          marca,
        });
        const pendientes: { etiqueta: string }[] = (p as any).datos_pendientes || [];
        showToast(pendientes.length
          ? t('proyectoForm.creadoConPendientes', { datos: pendientes.map((d) => d.etiqueta).join(', ') })
          : t('proyectoForm.creado'));
        reiniciar();
        router.replace({ pathname: '/(coord)/projects/[id]', params: { id: p.id } });
      } catch (e) {
        errorDeGuardado(e, t('proyectoForm.errores.noSePudoCrear'));
      }
    });
  }

  return (
    <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
      <ScreenHeader title={t('proyectoForm.titulo')} fallbackHref="/(coord)" />

      <ScrollView
        ref={scrollRef}
        contentContainerStyle={[styles.scroll, { paddingBottom: insets.bottom + 24 }]}
        keyboardShouldPersistTaps="handled"
      >
        <FormField
          label={t('proyectoForm.nombre')} obligatorio value={f.nombre}
          onChangeText={alCambiar<string>('nombre', poner('nombre'))} error={errores.nombre}
          placeholder={t('proyectoForm.nombrePlaceholder')} editable={!guardando}
        />
        <FormField
          label={t('proyectoForm.constructora')} value={f.constructora}
          onChangeText={poner('constructora')}
          placeholder={t('proyectoForm.constructoraPlaceholder')} editable={!guardando}
        />
        {!f.constructora.trim() ? <InlineWarning message={t('proyectoForm.pendienteAviso')} style={styles.aviso} /> : null}
        <FormField
          label={t('proyectoForm.contrato')} value={f.contrato}
          onChangeText={poner('contrato')}
          placeholder={t('proyectoForm.contratoPlaceholder')} editable={!guardando}
        />
        {!f.contrato.trim() ? <InlineWarning message={t('proyectoForm.pendienteAviso')} style={styles.aviso} /> : null}
        <FormField
          label={t('proyectoForm.objeto')} value={f.objeto} onChangeText={poner('objeto')}
          placeholder={t('proyectoForm.objetoPlaceholder')} multiline inputStyle={styles.multilinea}
          textAlignVertical="top" editable={!guardando}
        />
        <FormField
          label={t('proyectoForm.cliente')} value={f.cliente} onChangeText={poner('cliente')}
          placeholder={t('proyectoForm.clientePlaceholder')} editable={!guardando}
        />
        <ColorInput
          label={t('proyectoForm.colorInstitucional')}
          ayuda={t('proyectoForm.colorInstitucionalAyuda')}
          value={f.colorInstitucional}
          onChange={alCambiar<string>('colorInstitucional', poner('colorInstitucional'))}
          error={errores.colorInstitucional}
          editable={!guardando}
        />
        <ColorInput
          label={t('proyectoForm.colorPortada')}
          ayuda={t('proyectoForm.colorPortadaAyuda')}
          value={f.colorTema}
          onChange={alCambiar<string>('colorTema', poner('colorTema'))}
          error={errores.colorTema}
          editable={!guardando}
        />
        <FormField
          label={t('proyectoForm.fechaInicio')} value={f.fechaInicio}
          onChangeText={alCambiar<string>('fechaInicio', poner('fechaInicio'))} error={errores.fechaInicio}
          placeholder="15-01-2026" maxLength={10} editable={!guardando}
          keyboardType={Platform.OS === 'web' ? 'default' : 'numbers-and-punctuation'}
        />
        <FormField
          label={t('proyectoForm.fechaTermino')} value={f.fechaTermino}
          onChangeText={alCambiar<string>('fechaTermino', poner('fechaTermino'))} error={errores.fechaTermino}
          placeholder="30-06-2027" maxLength={10} editable={!guardando}
          keyboardType={Platform.OS === 'web' ? 'default' : 'numbers-and-punctuation'}
        />
        <FormField
          label={t('proyectoForm.descripcion')} value={f.descripcion} onChangeText={poner('descripcion')}
          placeholder={t('proyectoForm.descripcionPlaceholder')} multiline inputStyle={styles.multilinea}
          textAlignVertical="top" editable={!guardando}
        />
        <SelectorMarca value={marca} onChange={setMarca} disabled={guardando} />
        <SelectorTipoObra value={tipoObra} onChange={setTipoObra} disabled={guardando} />

        <InlineError message={errorGeneral} />

        <View style={{ height: spacing.md }} />
        <Button label={t('proyectoForm.crear')} onPress={onCreate} loading={guardando} fullWidth />
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: colors.bg },
  scroll: { paddingHorizontal: spacing.lg, paddingTop: spacing.md, gap: spacing.xs },
  multilinea: { minHeight: 80 },
  aviso: { marginTop: -spacing.xs, marginBottom: spacing.sm },
});
