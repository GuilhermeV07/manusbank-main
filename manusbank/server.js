import express from "express";
import cors from "cors";
import crypto from "crypto";
import { createClient } from "@supabase/supabase-js";

// ── Conexão com o Supabase ───────────────────────────────────
const SUPABASE_URL  = "https://ghmvegjeeuyqwunuqbbj.supabase.co";
const SUPABASE_KEY  = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImdobXZlZ2plZXV5cXd1bnVxYmJqIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODEwMzY4NTEsImV4cCI6MjA5NjYxMjg1MX0.40Mh5COIESBA7cLQrKy8oY3GG0HM-HJBlrYiOKBeq2A";
const supabase = createClient(SUPABASE_URL, SUPABASE_KEY);

const app  = express();
const PORT = 3000;

app.use(express.json());
app.use(cors({ origin: "http://localhost:5173", credentials: true }));

// ── Funções auxiliares ───────────────────────────────────────
function criptografarSenha(senha) {
  return crypto.createHash("sha256").update(senha).digest("hex");
}

function dataHoje() {
  const agora = new Date();
  const ano   = agora.getFullYear();
  const mes   = String(agora.getMonth() + 1).padStart(2, "0");
  const dia   = String(agora.getDate()).padStart(2, "0");
  return `${ano}-${mes}-${dia}`;
}

// ── Middleware de autenticação ───────────────────────────────
// O "token" aqui é o e-mail do usuário (igual ao server.js original)
async function autenticar(req, res, next) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return res.status(401).json({ erro: "Token não fornecido" });
  }

  const token = authHeader.split(" ")[1];

  const { data: usuario, error } = await supabase
    .from("usuarios")
    .select("*")
    .eq("email", token)
    .single();

  if (error || !usuario) {
    return res.status(401).json({ erro: "Usuário não encontrado. Faça login novamente." });
  }

  req.usuario      = usuario;
  req.usuarioEmail = token;
  next();
}

// ============================================================
//  ROTAS PÚBLICAS
// ============================================================

// POST /api/registro
app.post("/api/registro", async (req, res) => {
  const { nome, email, senha } = req.body;

  if (!nome || !email || !senha) {
    return res.status(400).json({ erro: "Preencha todos os campos" });
  }

  // Verifica se e-mail já existe
  const { data: existe } = await supabase
    .from("usuarios")
    .select("id")
    .eq("email", email)
    .single();

  if (existe) {
    return res.status(400).json({ erro: "Este email já está cadastrado" });
  }

  const { data: novo, error } = await supabase
    .from("usuarios")
    .insert({ nome, email, senha_hash: criptografarSenha(senha) })
    .select()
    .single();

  if (error) {
    console.error("Erro ao registrar:", error);
    return res.status(500).json({ erro: "Erro ao criar conta." });
  }

  return res.json({
    sucesso: true,
    token: email,
    user: { id: novo.id, nome, email },
  });
});

// POST /api/login
app.post("/api/login", async (req, res) => {
  const { email, senha } = req.body;

  if (!email || !senha) {
    return res.status(400).json({ erro: "Preencha email e senha" });
  }

  const { data: usuario } = await supabase
    .from("usuarios")
    .select("*")
    .eq("email", email)
    .single();

  if (!usuario) {
    return res.status(401).json({ erro: "Conta não encontrada. Faça o registro primeiro." });
  }

  if (usuario.senha_hash !== criptografarSenha(senha)) {
    return res.status(401).json({ erro: "Senha incorreta. Tente novamente." });
  }

  return res.json({
    sucesso: true,
    token: email,
    user: { id: usuario.id, nome: usuario.nome, email },
  });
});

app.post("/api/logout", (_req, res) => res.json({ sucesso: true }));

// ============================================================
//  ROTAS PROTEGIDAS
// ============================================================

// GET /api/dashboard
app.get("/api/dashboard", autenticar, async (req, res) => {
  const { data: transacoes } = await supabase
    .from("transacoes")
    .select("*")
    .eq("usuario_id", req.usuario.id)
    .order("data", { ascending: false });

  return res.json({
    usuario:    { nome: req.usuario.nome, email: req.usuario.email },
    saldo:      req.usuario.saldo || 0,
    transacoes: transacoes || [],
  });
});

// ── Relatórios ───────────────────────────────────────────────
function calcularJanela(periodo) {
  const hoje  = dataHoje();
  const [ano, mes] = hoje.split("-").map(Number);
  let dataInicio;

  if (periodo === "mes") {
    dataInicio = `${ano}-${String(mes).padStart(2, "0")}-01`;
  } else if (periodo === "3m") {
    const d = new Date(ano, mes - 1, 1);
    d.setMonth(d.getMonth() - 2);
    dataInicio = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-01`;
  } else if (periodo === "6m") {
    const d = new Date(ano, mes - 1, 1);
    d.setMonth(d.getMonth() - 5);
    dataInicio = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-01`;
  } else if (periodo === "ano") {
    dataInicio = `${ano}-01-01`;
  } else {
    dataInicio = `${ano}-${String(mes).padStart(2, "0")}-01`;
  }

  return { dataInicio, dataFim: hoje };
}

app.get("/api/relatorios", autenticar, async (req, res) => {
  const periodosValidos = ["mes", "3m", "6m", "ano"];
  const periodo = periodosValidos.includes(req.query.periodo) ? req.query.periodo : "mes";
  const { dataInicio, dataFim } = calcularJanela(periodo);

  const { data: transacoes } = await supabase
    .from("transacoes")
    .select("*")
    .eq("usuario_id", req.usuario.id)
    .gte("data", dataInicio)
    .lte("data", dataFim);

  const tiposReceita = ["deposito", "transferenciaEntrada"];
  const tiposDespesa = ["saque", "transferenciaSaida"];

  let totalReceitas = 0;
  let totalDespesas = 0;
  const despesasPorCategoria = {};
  const evolucaoPorMes = {};

  (transacoes || []).forEach((t) => {
    const valor = Number(t.valor) || 0;
    const [ano, mes] = t.data.split("-").map(Number);
    const mesKey = `${ano}-${String(mes).padStart(2, "0")}`;

    if (!evolucaoPorMes[mesKey]) {
      evolucaoPorMes[mesKey] = { nome: mesKey, receitas: 0, despesas: 0 };
    }

    if (tiposReceita.includes(t.tipo)) {
      totalReceitas += valor;
      evolucaoPorMes[mesKey].receitas += valor;
    }
    if (tiposDespesa.includes(t.tipo)) {
      totalDespesas += valor;
      evolucaoPorMes[mesKey].despesas += valor;
      const cat = t.categoria || t.descricao || "Outros";
      despesasPorCategoria[cat] = (despesasPorCategoria[cat] || 0) + valor;
    }
  });

  const { data: usuarioAtual } = await supabase
    .from("usuarios")
    .select("saldo")
    .eq("id", req.usuario.id)
    .single();

  return res.json({
    periodo,
    saldoAtual:           usuarioAtual?.saldo || 0,
    totalReceitas,
    totalDespesas,
    despesasPorCategoria: Object.entries(despesasPorCategoria)
      .map(([nome, valor]) => ({ nome, valor }))
      .sort((a, b) => b.valor - a.valor),
    evolucaoMensal: Object.values(evolucaoPorMes).sort((a, b) => a.nome.localeCompare(b.nome)),
    temDados:       (transacoes || []).length > 0,
  });
});

// ── Transações ───────────────────────────────────────────────

// POST /api/transacao
app.post("/api/transacao", autenticar, async (req, res) => {
  const { tipo, valor, descricao, data, categoria } = req.body;
  const dataTransacao = data || dataHoje();

  const { data: nova, error } = await supabase
    .from("transacoes")
    .insert({
      usuario_id: req.usuario.id,
      tipo,
      valor:      Number(valor),
      descricao:  descricao || "",
      categoria:  categoria || descricao || "Geral",
      data:       dataTransacao,
    })
    .select()
    .single();

  if (error) {
    console.error("Erro ao criar transação:", error);
    return res.status(500).json({ erro: "Erro ao salvar transação." });
  }

  // Atualiza saldo
  const delta = (tipo === "deposito" || tipo === "transferenciaEntrada")
    ? Number(valor)
    : -Number(valor);

  const novoSaldo = (req.usuario.saldo || 0) + delta;

  await supabase
    .from("usuarios")
    .update({ saldo: novoSaldo })
    .eq("id", req.usuario.id);

  return res.json({ sucesso: true, transacao: nova, saldo: novoSaldo });
});

// DELETE /api/transacao/:id
app.delete("/api/transacao/:id", autenticar, async (req, res) => {
  const id = Number(req.params.id);

  const { data: transacao } = await supabase
    .from("transacoes")
    .select("*")
    .eq("id", id)
    .eq("usuario_id", req.usuario.id)
    .single();

  if (!transacao) {
    return res.status(404).json({ erro: "Transação não encontrada" });
  }

  await supabase.from("transacoes").delete().eq("id", id);

  const delta = (transacao.tipo === "deposito" || transacao.tipo === "transferenciaEntrada")
    ? -Number(transacao.valor)
    : Number(transacao.valor);

  const novoSaldo = (req.usuario.saldo || 0) + delta;
  await supabase.from("usuarios").update({ saldo: novoSaldo }).eq("id", req.usuario.id);

  return res.json({ sucesso: true, saldo: novoSaldo });
});

// ── Contas a Receber ─────────────────────────────────────────

app.get("/api/contas-receber", autenticar, async (req, res) => {
  const { data } = await supabase
    .from("contas_receber")
    .select("*")
    .eq("usuario_id", req.usuario.id)
    .order("vencimento", { ascending: true });

  return res.json(data || []);
});

app.post("/api/contas-receber", autenticar, async (req, res) => {
  const { cliente, valor, vencimento, descricao } = req.body;

  if (!cliente || !valor || !vencimento) {
    return res.status(400).json({ erro: "Cliente, valor e vencimento são obrigatórios" });
  }

  const { data: nova, error } = await supabase
    .from("contas_receber")
    .insert({
      usuario_id: req.usuario.id,
      cliente,
      valor:      Number(valor),
      vencimento: String(vencimento).slice(0, 10),
      descricao:  descricao || "",
      status:     "pendente",
    })
    .select()
    .single();

  if (error) return res.status(500).json({ erro: "Erro ao salvar conta." });
  return res.status(201).json(nova);
});

app.patch("/api/contas-receber/:id/pagar", autenticar, async (req, res) => {
  const id = Number(req.params.id);

  const { data: conta } = await supabase
    .from("contas_receber")
    .select("*")
    .eq("id", id)
    .eq("usuario_id", req.usuario.id)
    .single();

  if (!conta) return res.status(404).json({ erro: "Conta não encontrada" });
  if (conta.status === "pago") return res.status(400).json({ erro: "Conta já está paga" });

  const hoje = dataHoje();

  await supabase
    .from("contas_receber")
    .update({ status: "pago", data_recebimento: hoje })
    .eq("id", id);

  // Registra transação de entrada
  const { data: novaTransacao } = await supabase
    .from("transacoes")
    .insert({
      usuario_id: req.usuario.id,
      tipo:       "deposito",
      valor:      conta.valor,
      descricao:  `Recebimento: ${conta.cliente}`,
      categoria:  "Contas a Receber",
      data:       hoje,
    })
    .select()
    .single();

  const novoSaldo = (req.usuario.saldo || 0) + conta.valor;
  await supabase.from("usuarios").update({ saldo: novoSaldo }).eq("id", req.usuario.id);

  return res.json({
    conta:     { ...conta, status: "pago", data_recebimento: hoje },
    transacao: novaTransacao,
    saldo:     novoSaldo,
  });
});

app.delete("/api/contas-receber/:id", autenticar, async (req, res) => {
  await supabase
    .from("contas_receber")
    .delete()
    .eq("id", Number(req.params.id))
    .eq("usuario_id", req.usuario.id);

  return res.json({ sucesso: true });
});

// ── Contas a Pagar ───────────────────────────────────────────

app.get("/api/contas-pagar", autenticar, async (req, res) => {
  const { data } = await supabase
    .from("contas_pagar")
    .select("*")
    .eq("usuario_id", req.usuario.id)
    .order("vencimento", { ascending: true });

  return res.json(data || []);
});

app.post("/api/contas-pagar", autenticar, async (req, res) => {
  const { titulo, tipo, valor, vencimento, descricao } = req.body;

  if (!titulo || !valor || !vencimento) {
    return res.status(400).json({ erro: "Título, valor e vencimento são obrigatórios" });
  }

  const { data: nova, error } = await supabase
    .from("contas_pagar")
    .insert({
      usuario_id: req.usuario.id,
      titulo,
      tipo:       tipo || "geral",
      valor:      Number(valor),
      vencimento: String(vencimento).slice(0, 10),
      descricao:  descricao || "",
      status:     "pendente",
    })
    .select()
    .single();

  if (error) return res.status(500).json({ erro: "Erro ao salvar conta." });
  return res.status(201).json(nova);
});

app.patch("/api/contas-pagar/:id/pagar", autenticar, async (req, res) => {
  const id = Number(req.params.id);

  const { data: conta } = await supabase
    .from("contas_pagar")
    .select("*")
    .eq("id", id)
    .eq("usuario_id", req.usuario.id)
    .single();

  if (!conta) return res.status(404).json({ erro: "Conta não encontrada" });
  if (conta.status === "pago") return res.status(400).json({ erro: "Conta já está paga" });

  const hoje = dataHoje();

  await supabase
    .from("contas_pagar")
    .update({ status: "pago", data_pagamento: hoje })
    .eq("id", id);

  const { data: novaTransacao } = await supabase
    .from("transacoes")
    .insert({
      usuario_id: req.usuario.id,
      tipo:       "saque",
      valor:      conta.valor,
      descricao:  `Pagamento: ${conta.titulo}`,
      categoria:  conta.tipo || "Contas a Pagar",
      data:       hoje,
    })
    .select()
    .single();

  const novoSaldo = (req.usuario.saldo || 0) - conta.valor;
  await supabase.from("usuarios").update({ saldo: novoSaldo }).eq("id", req.usuario.id);

  return res.json({
    conta:     { ...conta, status: "pago", data_pagamento: hoje },
    transacao: novaTransacao,
    saldo:     novoSaldo,
  });
});

app.delete("/api/contas-pagar/:id", autenticar, async (req, res) => {
  await supabase
    .from("contas_pagar")
    .delete()
    .eq("id", Number(req.params.id))
    .eq("usuario_id", req.usuario.id);

  return res.json({ sucesso: true });
});

// ── Metas Financeiras ────────────────────────────────────────

app.get("/api/metas", autenticar, async (req, res) => {
  const { data } = await supabase
    .from("metas_financeiras")
    .select("id, titulo, valor_alvo, valor_atual, data_meta, descricao")
    .eq("usuario_id", req.usuario.id)
    .order("data_meta", { ascending: true });

  // Renomeia para o formato que o frontend espera
  const metas = (data || []).map((m) => ({
    id:         m.id,
    titulo:     m.titulo,
    valorAlvo:  Number(m.valor_alvo),
    valorAtual: Number(m.valor_atual),
    dataMeta:   m.data_meta,
    descricao:  m.descricao,
  }));

  return res.json(metas);
});

app.post("/api/metas", autenticar, async (req, res) => {
  const { titulo, valorAlvo, dataMeta, descricao } = req.body;

  if (!titulo || !valorAlvo || !dataMeta) {
    return res.status(400).json({ erro: "Título, valor alvo e data são obrigatórios" });
  }

  const { data: nova, error } = await supabase
    .from("metas_financeiras")
    .insert({
      usuario_id:  req.usuario.id,
      titulo,
      valor_alvo:  Number(valorAlvo),
      valor_atual: 0,
      data_meta:   String(dataMeta).slice(0, 10),
      descricao:   descricao || "",
    })
    .select()
    .single();

  if (error) return res.status(500).json({ erro: "Erro ao salvar meta." });

  return res.status(201).json({
    id:         nova.id,
    titulo:     nova.titulo,
    valorAlvo:  Number(nova.valor_alvo),
    valorAtual: 0,
    dataMeta:   nova.data_meta,
    descricao:  nova.descricao,
  });
});

app.patch("/api/metas/:id/aportar", autenticar, async (req, res) => {
  const id    = Number(req.params.id);
  const valor = Number(req.body.valor);

  if (!valor || valor <= 0) return res.status(400).json({ erro: "Valor inválido" });

  const { data: meta } = await supabase
    .from("metas_financeiras")
    .select("*")
    .eq("id", id)
    .eq("usuario_id", req.usuario.id)
    .single();

  if (!meta) return res.status(404).json({ erro: "Meta não encontrada" });

  const novoValor = Number(meta.valor_atual) + valor;

  const { data: atualizada } = await supabase
    .from("metas_financeiras")
    .update({ valor_atual: novoValor })
    .eq("id", id)
    .select()
    .single();

  return res.json({
    meta: {
      id:         atualizada.id,
      titulo:     atualizada.titulo,
      valorAlvo:  Number(atualizada.valor_alvo),
      valorAtual: Number(atualizada.valor_atual),
      dataMeta:   atualizada.data_meta,
      descricao:  atualizada.descricao,
    },
  });
});

app.patch("/api/metas/:id/desaportar", autenticar, async (req, res) => {
  const id    = Number(req.params.id);
  const valor = Number(req.body.valor);

  if (!valor || valor <= 0) return res.status(400).json({ erro: "Valor inválido" });

  const { data: meta } = await supabase
    .from("metas_financeiras")
    .select("*")
    .eq("id", id)
    .eq("usuario_id", req.usuario.id)
    .single();

  if (!meta) return res.status(404).json({ erro: "Meta não encontrada" });

  const novoValor = Math.max(0, Number(meta.valor_atual) - valor);

  const { data: atualizada } = await supabase
    .from("metas_financeiras")
    .update({ valor_atual: novoValor })
    .eq("id", id)
    .select()
    .single();

  return res.json({
    meta: {
      id:         atualizada.id,
      titulo:     atualizada.titulo,
      valorAlvo:  Number(atualizada.valor_alvo),
      valorAtual: Number(atualizada.valor_atual),
      dataMeta:   atualizada.data_meta,
      descricao:  atualizada.descricao,
    },
  });
});

app.delete("/api/metas/:id", autenticar, async (req, res) => {
  const { error } = await supabase
    .from("metas_financeiras")
    .delete()
    .eq("id", Number(req.params.id))
    .eq("usuario_id", req.usuario.id);

  if (error) return res.status(404).json({ erro: "Meta não encontrada" });
  return res.json({ sucesso: true });
});

// ── Inicia o servidor ────────────────────────────────────────
app.listen(PORT, () => {
  console.log(`🚀 Servidor rodando na porta ${PORT}`);
  console.log(`🗄️  Banco de dados: Supabase`);
});