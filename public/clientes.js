"use strict";

// Aba Clientes: quem foi abordado, quem respondeu, quem está em espera e quanto entrou.
// Usa as funções de app.js ($, el, icone, chamarApi, botaoLink, botaoWhatsapp, plural…).

const STATUS = {
  a_abordar: "A abordar",
  em_espera: "Em espera",
  respondeu: "Respondeu",
  previa: "Prévia enviada",
  fechou: "Fechou",
  sem_interesse: "Sem interesse",
  sem_resposta: "Não respondeu",
};
const CAMPOS_COM_ERRO = {
  nome: "o nome (mínimo de 2 letras)", instagram: "o Instagram (use @perfil ou o link)", telefone: "o telefone",
  valor_fechado: "o valor fechado", pagamentos: "o pagamento", abordado_em: "a data da abordagem",
  proximo_contato: "a data para chamar de novo",
};
const reais = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });

const clientes = { lista: [], hoje: "", filtro: "todos", aberto: null, pagamentos: [], placeId: "" };

// ---------- Datas e dinheiro ----------

function comoData(iso) {
  const [ano, mes, dia] = iso.slice(0, 10).split("-").map(Number);
  return new Date(ano, mes - 1, dia);
}

function dataCurta(iso) {
  return comoData(iso).toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit", year: "2-digit" });
}

function diasDesde(iso) {
  return Math.round((comoData(clientes.hoje) - comoData(iso)) / 86400000);
}

function haQuantoTempo(iso) {
  const dias = diasDesde(iso);
  return dias <= 0 ? "hoje" : dias === 1 ? "ontem" : `há ${dias} dias`;
}

// Aceita 1200, 1.200, 1200,50, 1.200,50 e R$ 1.200. Devolve null se não for um valor.
function lerDinheiro(texto) {
  let limpo = texto.replace(/[R$\s]/gi, "");
  if (!limpo) return 0;
  if (limpo.includes(",")) limpo = limpo.replace(/\./g, "").replace(",", ".");
  else if (/^\d{1,3}(\.\d{3})+$/.test(limpo)) limpo = limpo.replace(/\./g, "");
  return /^\d+(\.\d{1,2})?$/.test(limpo) ? Number(limpo) : null;
}

function escreverDinheiro(valor) {
  return valor ? valor.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : "";
}

const somar = (valores) => Math.round(valores.reduce((total, valor) => total + valor, 0) * 100) / 100;
const recebidoDe = (c) => somar(c.pagamentos.map((p) => p.valor));
const aReceberDe = (c) => (c.status === "fechou" ? Math.max(0, somar([c.valor_fechado, -recebidoDe(c)])) : 0);
const paraChamar = (c) => Boolean(c.proximo_contato) && c.proximo_contato <= clientes.hoje;

// ---------- Carregar ----------

async function carregarContatos() {
  try {
    const { ok, status, dados, detalhe } = await chamarApi("/api/contatos");
    if (status === 401) return;
    if (!ok) throw new Error(detalhe.mensagem);
    clientes.lista = dados.contatos;
    clientes.hoje = dados.hoje;
    $("mensagem-clientes").hidden = true;
    desenharClientes();
    if (estado.resultados.length) desenhar(); // marca quem já foi registrado
  } catch (erro) {
    avisarClientes(erro.message && !(erro instanceof TypeError) ? comMaiuscula(erro.message) : "Não consegui carregar os contatos. Confira a internet.");
  }
}

function esquecerContatos() {
  clientes.lista = [];
  if ($("ficha").open) $("ficha").close();
  $("lista-clientes").replaceChildren();
  $("numeros").replaceChildren();
}

function avisarClientes(texto) {
  $("mensagem-clientes").textContent = texto;
  $("mensagem-clientes").hidden = !texto;
}

function trocarAba(nome) {
  const naBusca = nome === "buscar";
  $("aba-buscar").hidden = !naBusca;
  $("aba-clientes").hidden = naBusca;
  $("uso").hidden = !naBusca;
  $("busca-compacta").hidden = !(naBusca && $("form-busca").classList.contains("recolhida"));
  for (const [id, atual] of [["ir-buscar", naBusca], ["ir-clientes", !naBusca]]) {
    if (atual) $(id).setAttribute("aria-current", "page");
    else $(id).removeAttribute("aria-current");
  }
  window.scrollTo({ top: 0 });
  if (!naBusca) carregarContatos();
}

// ---------- Números ----------

function noPeriodo(iso) {
  if (!iso) return false;
  const [ano, mes] = clientes.hoje.split("-").map(Number);
  switch ($("periodo").value) {
    case "mes": return iso.startsWith(clientes.hoje.slice(0, 7));
    case "mes_passado": {
      const passado = mes === 1 ? `${ano - 1}-12` : `${ano}-${String(mes - 1).padStart(2, "0")}`;
      return iso.startsWith(passado);
    }
    case "ano": return iso.startsWith(String(ano));
    default: return true;
  }
}

function desenharNumeros() {
  const abordados = clientes.lista.filter((c) => noPeriodo(c.abordado_em));
  const responderam = abordados.filter((c) => c.respondeu_em).length;
  const taxa = abordados.length ? Math.round((responderam / abordados.length) * 100) : 0;
  const pagamentos = clientes.lista.flatMap((c) => c.pagamentos).filter((p) => noPeriodo(p.data));
  const espera = clientes.lista.filter((c) => c.status === "em_espera").length;
  const devendo = clientes.lista.filter((c) => aReceberDe(c) > 0);
  const blocos = [
    ["Faturamento", reais.format(somar(pagamentos.map((p) => p.valor))), plural(pagamentos.length, "pagamento recebido", "pagamentos recebidos"), "destaque"],
    ["A receber", reais.format(somar(devendo.map(aReceberDe))), devendo.length ? `de ${plural(devendo.length, "cliente", "clientes")}, hoje` : "ninguém devendo hoje", ""],
    ["Abordados", numero.format(abordados.length), "no período", ""],
    ["Responderam", numero.format(responderam), abordados.length ? `${taxa}% dos abordados` : "no período", ""],
    ["Em espera", numero.format(espera), "sem resposta, hoje", ""],
    ["Fecharam", numero.format(clientes.lista.filter((c) => noPeriodo(c.fechado_em)).length), "no período", ""],
  ];
  $("numeros").replaceChildren(...blocos.map(([titulo, valor, detalhe, classe]) => {
    const bloco = el("div", `numero ${classe}`.trim());
    bloco.append(el("dt", "", titulo), el("dd", "numero-valor", valor), el("dd", "numero-detalhe", detalhe));
    return bloco;
  }));
}

// ---------- Lista ----------

const semAcento = (texto) => texto.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

function visiveis() {
  const procura = semAcento($("procurar").value.trim()).replace(/^@/, "");
  const digitos = procura.replace(/\D/g, "");
  return clientes.lista
    .filter((c) => {
      if (clientes.filtro === "chamar" ? !paraChamar(c) : clientes.filtro !== "todos" && c.status !== clientes.filtro) return false;
      if (!procura) return true;
      const texto = semAcento([c.nome, c.instagram, c.nicho, c.cidade].join(" "));
      return texto.includes(procura) || (digitos.length >= 4 && c.telefone.replace(/\D/g, "").includes(digitos));
    })
    .sort((a, b) => paraChamar(b) - paraChamar(a)); // o resto mantém os mais recentes primeiro
}

function desenharChips() {
  const contar = (chave) => (chave === "todos" ? clientes.lista.length : chave === "chamar" ? clientes.lista.filter(paraChamar).length : clientes.lista.filter((c) => c.status === chave).length);
  const opcoes = [["todos", "Todos"], ["chamar", "Chamar hoje"], ...Object.entries(STATUS)];
  $("chips-status").replaceChildren(...opcoes.map(([chave, rotulo]) => {
    const chip = el("button", "chip", `${rotulo} (${contar(chave)})`);
    chip.type = "button";
    chip.setAttribute("aria-pressed", clientes.filtro === chave);
    chip.addEventListener("click", () => {
      clientes.filtro = chave;
      desenharClientes();
    });
    return chip;
  }));
  const chamar = contar("chamar");
  $("aviso-chamar").hidden = !chamar;
  $("aviso-chamar").textContent = chamar;
  $("aviso-chamar").title = `${chamar} para chamar hoje`;
}

function seletorDeStatus(c) {
  const seletor = el("select", `situacao situacao-${c.status}`);
  seletor.setAttribute("aria-label", `Situação de ${c.nome}`);
  preencherStatus(seletor, c.status);
  seletor.addEventListener("change", async () => {
    const novo = seletor.value;
    if (novo === "fechou" && !c.valor_fechado) { // fechou: pede o valor
      seletor.value = c.status;
      abrirFicha(c, { status: "fechou" });
      return;
    }
    seletor.disabled = true;
    const { ok, texto } = await salvarContato(c, { ...c, status: novo, proximo_contato: null });
    if (!ok) {
      desenharClientes();
      avisarClientes(texto);
    }
  });
  return seletor;
}

function preencherStatus(seletor, atual) {
  seletor.replaceChildren(...Object.entries(STATUS).map(([valor, rotulo]) => new Option(rotulo, valor, false, valor === atual)));
}

function numeroWhatsapp(telefone) {
  const digitos = telefone.replace(/\D/g, "");
  if (digitos.length === 10 || digitos.length === 11) return `55${digitos}`;
  return digitos.length >= 12 && digitos.length <= 15 ? digitos : "";
}

function cartaoDoCliente(c) {
  const cartao = el("article", "card cliente");
  cartao.classList.toggle("chamar", paraChamar(c));
  cartao.append(seletorDeStatus(c), el("h3", "card-nome", c.nome));
  const onde = [c.nicho, c.cidade].filter(Boolean).join(" · ");
  if (onde) cartao.append(el("p", "cliente-linha", onde));
  if (c.telefone) cartao.append(linhaInfo("telefone", c.telefone));

  const tempo = [];
  if (c.abordado_em) tempo.push(`Abordado ${haQuantoTempo(c.abordado_em)}`);
  if (c.proximo_contato) tempo.push(paraChamar(c) ? "chamar hoje" : `chamar em ${dataCurta(c.proximo_contato)}`);
  if (tempo.length) cartao.append(linhaInfo("relogio", tempo.join(" · ")));

  if (c.valor_fechado || c.pagamentos.length) {
    const falta = aReceberDe(c);
    cartao.append(el("p", "cliente-dinheiro", `Recebido ${reais.format(recebidoDe(c))}${falta ? ` · falta ${reais.format(falta)}` : ""}`));
  }
  if (c.anotacoes) cartao.append(el("p", "cliente-nota", c.anotacoes));

  const acoes = el("div", "card-acoes");
  const whatsapp = numeroWhatsapp(c.telefone);
  if (whatsapp) acoes.append(botaoWhatsapp({ whatsapp: `https://wa.me/${whatsapp}`, whatsapp_numero: whatsapp, whatsapp_provavel: false }));
  if (c.instagram) acoes.append(botaoLink(`https://www.instagram.com/${c.instagram}/`, "Instagram", "instagram", "Abrir o perfil"));
  const abrir = el("button", "botao-acao", "Abrir ficha");
  abrir.type = "button";
  abrir.addEventListener("click", () => abrirFicha(c));
  acoes.append(abrir);
  cartao.append(acoes);
  return cartao;
}

function desenharClientes() {
  desenharNumeros();
  desenharChips();
  const lista = visiveis();
  $("lista-clientes").replaceChildren(...lista.map(cartaoDoCliente));
  if (!lista.length) {
    $("lista-clientes").append(el("p", "lista-vazia", clientes.lista.length ? "Ninguém nessa lista." : "Nenhum contato ainda. Toque em “+ Novo contato” para registrar o primeiro."));
  }
  $("baixar-planilha").hidden = !clientes.lista.length;
}

// ---------- Botão "Registrar" nos resultados da busca ----------

function botaoRegistrar(r) {
  const jaExiste = clientes.lista.find((c) => c.place_id && c.place_id === r.place_id);
  const botao = el("button", `botao-acao ${jaExiste ? "ja-registrado" : ""}`.trim());
  botao.type = "button";
  botao.append(icone("registrar"), jaExiste ? `Já registrado: ${STATUS[jaExiste.status]}` : "Registrar");
  botao.addEventListener("click", () => {
    if (jaExiste) return abrirFicha(jaExiste);
    abrirFicha(null, { place_id: r.place_id, nicho: estado.pedido.nicho, cidade: estado.pedido.cidade },
      `Você está registrando “${r.nome}”${r.telefone ? `, ${r.telefone}` : ""}. Confira no perfil da pessoa e digite o nome e o telefone: as regras do Google não permitem copiar do resultado.`);
  });
  return botao;
}

// ---------- Ficha ----------

function abrirFicha(contato, extras = {}, dica = "") {
  const c = { nome: "", telefone: "", instagram: "", nicho: "", cidade: "", status: "em_espera", canal: "", site: "", abordado_em: null,
    proximo_contato: null, valor_fechado: 0, pagamentos: [], mensagem: "", anotacoes: "", place_id: "", historico: [], ...contato, ...extras };
  clientes.aberto = contato;
  clientes.pagamentos = c.pagamentos.map((p) => ({ ...p }));
  clientes.placeId = c.place_id;
  $("ficha-titulo").textContent = contato ? c.nome : "Novo contato";
  $("ficha-dica").textContent = dica;
  $("ficha-dica").hidden = !dica;
  $("f-nome").value = c.nome;
  $("f-telefone").value = c.telefone;
  $("f-instagram").value = c.instagram ? `@${c.instagram}` : "";
  $("f-nicho").value = c.nicho;
  $("f-cidade").value = c.cidade;
  preencherStatus($("f-status"), c.status);
  $("f-canal").value = c.canal;
  $("f-site").value = c.site;
  $("f-abordado").value = c.abordado_em || (contato ? "" : clientes.hoje);
  $("f-proximo").value = c.proximo_contato || "";
  $("f-mensagem").value = c.mensagem;
  $("f-anotacoes").value = c.anotacoes;
  $("f-valor").value = escreverDinheiro(c.valor_fechado);
  $("p-valor").value = $("p-descricao").value = "";
  $("p-data").value = clientes.hoje;
  $("bloco-historico").hidden = !c.historico.length;
  $("historico").replaceChildren(...[...c.historico].reverse().map((h) => el("li", "", `${dataCurta(h.em)} às ${h.em.slice(11, 16)}: ${STATUS[h.status]}`)));
  $("apagar-contato").hidden = !contato;
  desarmarApagar();
  avisarFicha("");
  desenharPagamentos();
  $("ficha").showModal();
  $("ficha").querySelector(".ficha-corpo").scrollTop = 0;
  if (extras.status === "fechou") $("f-valor").focus();
  else if (contato) $("ficha-titulo").focus();
}

function avisarFicha(texto, repetido = false) {
  $("mensagem-ficha").textContent = texto;
  $("mensagem-ficha").hidden = !texto;
  $("mesmo-assim").hidden = !repetido;
}

function desenharPagamentos() {
  $("pagamentos").replaceChildren(...clientes.pagamentos.map((p, posicao) => {
    const item = el("li");
    const tirar = el("button", "botao-fechar", "×");
    tirar.type = "button";
    tirar.setAttribute("aria-label", `Tirar pagamento de ${reais.format(p.valor)}`);
    tirar.addEventListener("click", () => {
      clientes.pagamentos.splice(posicao, 1);
      desenharPagamentos();
    });
    item.append(el("span", "", `${reais.format(p.valor)} em ${dataCurta(p.data)}${p.descricao ? ` · ${p.descricao}` : ""}`), tirar);
    return item;
  }));
  const recebido = somar(clientes.pagamentos.map((p) => p.valor));
  const falta = somar([lerDinheiro($("f-valor").value) || 0, -recebido]);
  $("saldo").textContent = `Recebido: ${reais.format(recebido)}${falta > 0 ? ` · Falta: ${reais.format(falta)}` : ""}`;
}

// Devolve false se o que foi digitado não é um valor válido.
function somarPagamento() {
  const texto = $("p-valor").value.trim();
  if (!texto) return true;
  const valor = lerDinheiro(texto);
  if (!valor || !$("p-data").value) {
    avisarFicha("Confira o valor e a data do pagamento.");
    return false;
  }
  clientes.pagamentos.push({ data: $("p-data").value, valor, descricao: $("p-descricao").value.trim() });
  $("p-valor").value = $("p-descricao").value = "";
  avisarFicha("");
  desenharPagamentos();
  return true;
}

async function salvarContato(contato, dados) {
  try {
    const { ok, dados: resposta, detalhe } = await chamarApi(
      contato ? `/api/contatos/${contato.id}` : "/api/contatos", { ...dados, versao: contato?.versao ?? 0 }, contato ? "PUT" : "POST");
    if (ok) {
      clientes.lista = [resposta, ...clientes.lista.filter((c) => c.id !== resposta.id)];
      avisarClientes("");
      desenharClientes();
      if (estado.resultados.length) desenhar();
      return { ok: true };
    }
    if (detalhe.desatualizado) await carregarContatos();
    if (Array.isArray(resposta.detail)) {
      const campos = [...new Set(resposta.detail.map((d) => CAMPOS_COM_ERRO[d.loc[1]] || d.loc[1]))];
      return { ok: false, texto: `Confira ${campos.join(" e ")}.` };
    }
    return { ok: false, repetido: Boolean(detalhe.repetido), texto: comMaiuscula(detalhe.mensagem || "não foi possível salvar.") };
  } catch {
    return { ok: false, texto: "Não consegui salvar. Confira a internet e tente de novo." };
  }
}

async function salvarFicha(mesmoRepetido = false) {
  if (!somarPagamento()) return;
  const valor = lerDinheiro($("f-valor").value);
  if (valor === null) return avisarFicha("Confira o valor fechado. Exemplo: 1.200,00");
  const botao = $("salvar-ficha");
  botao.disabled = true;
  botao.textContent = "Salvando…";
  const resultado = await salvarContato(clientes.aberto, {
    nome: $("f-nome").value, telefone: $("f-telefone").value, instagram: $("f-instagram").value,
    nicho: $("f-nicho").value, cidade: $("f-cidade").value, status: $("f-status").value, canal: $("f-canal").value,
    site: $("f-site").value, abordado_em: $("f-abordado").value || null, proximo_contato: $("f-proximo").value || null,
    valor_fechado: valor, pagamentos: clientes.pagamentos, mensagem: $("f-mensagem").value,
    anotacoes: $("f-anotacoes").value, place_id: clientes.placeId, mesmo_repetido: mesmoRepetido,
  });
  botao.disabled = false;
  botao.textContent = "Salvar";
  if (resultado.ok) $("ficha").close();
  else avisarFicha(resultado.texto, resultado.repetido);
}

// Apagar pede um segundo toque no mesmo botão.
function desarmarApagar() {
  $("apagar-contato").dataset.armado = "";
  $("apagar-contato").textContent = "Apagar";
}

async function apagarContato() {
  const botao = $("apagar-contato");
  if (!botao.dataset.armado) {
    botao.dataset.armado = "1";
    botao.textContent = "Toque de novo para apagar";
    return;
  }
  const { id } = clientes.aberto;
  try {
    const { ok, detalhe } = await chamarApi(`/api/contatos/${id}`, {}, "DELETE");
    if (!ok) return avisarFicha(comMaiuscula(detalhe.mensagem || "não foi possível apagar."));
    clientes.lista = clientes.lista.filter((c) => c.id !== id);
    $("ficha").close();
    desenharClientes();
    if (estado.resultados.length) desenhar();
  } catch {
    avisarFicha("Não consegui apagar. Confira a internet.");
  }
}

$("ir-buscar").addEventListener("click", () => trocarAba("buscar"));
$("ir-clientes").addEventListener("click", () => trocarAba("clientes"));
$("novo-contato").addEventListener("click", () => abrirFicha(null));
$("fechar-ficha").addEventListener("click", () => $("ficha").close());
$("form-ficha").addEventListener("submit", (evento) => {
  evento.preventDefault();
  salvarFicha();
});
$("mesmo-assim").addEventListener("click", () => salvarFicha(true));
$("apagar-contato").addEventListener("click", apagarContato);
$("somar-pagamento").addEventListener("click", somarPagamento);
$("f-valor").addEventListener("input", desenharPagamentos);
$("periodo").addEventListener("change", desenharNumeros);
$("procurar").addEventListener("input", desenharClientes);
