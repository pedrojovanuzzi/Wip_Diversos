package br.com.wiptelecomunicacoes.chamados

import android.app.Activity
import android.graphics.Typeface
import android.graphics.drawable.Drawable
import android.graphics.drawable.GradientDrawable
import android.os.Bundle
import android.util.TypedValue
import android.view.Gravity
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView

/** Base das telas: uma coluna que rola e as peças com a aparência do app. */
abstract class Tela : Activity() {
    protected lateinit var coluna: LinearLayout

    override fun onCreate(estado: Bundle?) {
        super.onCreate(estado)
        coluna = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(20), dp(24), dp(20), dp(24))
        }
        setContentView(ScrollView(this).apply {
            isFillViewport = true
            addView(coluna)
        })
    }

    protected fun dp(v: Int) = (v * resources.displayMetrics.density).toInt()

    protected fun margem(cima: Int, baixo: Int) = LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT).apply {
        topMargin = dp(cima)
        bottomMargin = dp(baixo)
    }

    protected fun texto(t: String, tamanho: Float, cor: Int = R.color.texto, negrito: Boolean = false) =
        TextView(this).apply {
            text = t
            textSize = tamanho
            setTextColor(getColor(cor))
            if (negrito) setTypeface(typeface, Typeface.BOLD)
        }

    protected fun caixa(fundo: Int, borda: Int) = GradientDrawable().apply {
        cornerRadius = dp(8).toFloat()
        setColor(getColor(fundo))
        setStroke(dp(1), getColor(borda))
    }

    protected fun campo(tipo: Int, dica: String) = EditText(this).apply {
        // Nesta ordem: setSingleLine depois do tipo deixaria a senha à mostra.
        setSingleLine()
        inputType = tipo
        setAutofillHints(dica)
        textSize = 16f
        setTextColor(getColor(R.color.texto))
        background = caixa(R.color.cartao, R.color.borda)
        minHeight = dp(48)
        setPadding(dp(12), dp(8), dp(12), dp(8))
    }

    protected fun botao(t: String, cheio: Boolean) = Button(this).apply {
        text = t
        isAllCaps = false
        textSize = 16f
        stateListAnimator = null
        minHeight = dp(48)
        gravity = Gravity.CENTER
        setTextColor(getColor(if (cheio) R.color.sobre_destaque else R.color.texto))
        background = if (cheio) caixa(R.color.destaque, R.color.destaque) else caixa(R.color.cartao, R.color.borda)
    }

    /** Efeito de toque do sistema, para o que é clicável sem ser botão. */
    protected fun toque(): Drawable? {
        val v = TypedValue()
        theme.resolveAttribute(android.R.attr.selectableItemBackground, v, true)
        return getDrawable(v.resourceId)
    }
}
