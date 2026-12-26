"""
Registro de contatos do CWD Leads: quem foi abordado, quem respondeu, quem está
em espera, quem fechou e quanto entrou.

Tudo aqui é digitado por quem usa o sistema. Os dados do Google continuam sem ser
guardados (a política da Places API só permite guardar o place ID), por isso o
servidor nunca copia nome ou telefone de um resultado da busca para cá.
"""

import csv
import io
import re
import secrets
from datetime import date, datetime, timedelta
from typing import Literal, Optional

from pydantic import BaseModel, ConfigDict, Field, field_validator

import armazenamento
from buscar_clientes import FUSO_BRASILIA

MAXIMO_DE_CONTATOS = 5000
MAXIMO_DE_HISTORICO = 60

STATUS = {
    "a_abordar": "A abordar",
    "em_espera": "Em espera",
    "respondeu": "Respondeu",
    "previa": "Prévia enviada",
    "fechou": "Fechou",
    "sem_interesse": "Sem interesse",
    "sem_resposta": "Não respondeu",
}
# Chegar a um destes significa que a pessoa respondeu em algum momento.
STATUS_COM_RESPOSTA = {"respondeu", "previa", "fechou", "sem_interesse"}
# Conversa parada: sai da lista de "chamar hoje".
STATUS_ENCERRADOS = {"fechou", "sem_interesse", "sem_resposta"}
# Dias até o próximo contato, quando a pessoa não escolhe uma data.
DIAS_PARA_RETORNO = {"em_espera": 2, "previa": 2}


class ErroContato(Exception):
    def __init__(self, status, mensagem, **extra):
        super().__init__(mensagem)
        self.status, self.mensagem, self.extra = status, mensagem, extra


class Pagamento(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)

    data: date
    valor: float = Field(gt=0, le=1_000_000, allow_inf_nan=False)
    descricao: str = Field(default="", max_length=80)


class DadosDoContato(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)

    nome: str = Field(min_length=2, max_length=100)
    telefone: str = Field(default="", max_length=30)
    instagram: str = Field(default="", max_length=120)
    nicho: str = Field(default="", max_length=60)
    cidade: str = Field(default="", max_length=60)
    canal: Literal["", "instagram", "whatsapp", "indicacao", "outro"] = ""
    site: Literal["", "nao_tem", "fraco", "bom"] = ""
    status: Literal[tuple(STATUS)] = "a_abordar"
    abordado_em: Optional[date] = None
    proximo_contato: Optional[date] = None
    valor_fechado: float = Field(default=0, ge=0, le=1_000_000, allow_inf_nan=False)
    pagamentos: list[Pagamento] = Field(default_factory=list, max_length=200)
    mensagem: str = Field(default="", max_length=3000)
    anotacoes: str = Field(default="", max_length=3000)
    place_id: str = Field(default="", max_length=300)

    @field_validator("instagram")
    @classmethod
    def so_o_usuario(cls, valor):
        """Aceita @perfil, perfil ou o link inteiro; guarda só o nome do perfil."""
        valor = re.sub(r"^(https?://)?(www\.)?instagram\.com/", "", valor, flags=re.I)
        valor = re.split(r"[/?#]", valor.lstrip("@"))[0].lower()
        if valor and not re.fullmatch(r"[a-z0-9._]{1,30}", valor):
            raise ValueError("instagram inválido")
        return valor

    @field_validator("place_id")
    @classmethod
    def place_id_simples(cls, valor):
        if valor and not re.fullmatch(r"[\w-]+", valor):
            raise ValueError("place_id inválido")
        return valor


class PedidoDeContato(DadosDoContato):
    versao: int = 0  # na edição: a versão que estava na tela
    mesmo_repetido: bool = False  # "cadastrar mesmo assim"


def hoje():
    return datetime.now(FUSO_BRASILIA).date()


def agora():
    return datetime.now(FUSO_BRASILIA).isoformat(timespec="seconds")


def telefone_normalizado(telefone):
    """Só os dígitos, sem o 55 do Brasil, para comparar números."""
    digitos = re.sub(r"\D", "", telefone)
    if len(digitos) in (12, 13) and digitos.startswith("55"):
        digitos = digitos[2:]
    return digitos if len(digitos) >= 8 else ""


def procurar_repetido(contatos, dados, ignorar=None):
    telefone = telefone_normalizado(dados.telefone)
    for contato in contatos:
        if contato["id"] == ignorar:
            continue
        if (
            (telefone and telefone == telefone_normalizado(contato["telefone"]))
            or (dados.instagram and dados.instagram == contato["instagram"])
            or (dados.place_id and dados.place_id == contato["place_id"])
        ):
            return contato
    return None


def _aplicar(contato, dados):
    """Copia o formulário para o contato e cuida das datas e do histórico."""
    anterior = contato.get("status")
    campos = dados.model_dump(mode="json", exclude={"versao", "mesmo_repetido"})
    contato.update(campos)
    status = dados.status
    dia = hoje()

    if status != "a_abordar" and not contato["abordado_em"]:
        contato["abordado_em"] = dia.isoformat()
    if status == "a_abordar":
        contato["abordado_em"] = None

    if status in STATUS_COM_RESPOSTA:
        contato["respondeu_em"] = contato.get("respondeu_em") or dia.isoformat()
    elif status == "a_abordar" or contato.get("respondeu_em") == dia.isoformat():
        # Voltou atrás no mesmo dia: foi clique errado. Quem respondeu antes e depois
        # sumiu continua contando como "respondeu".
        contato["respondeu_em"] = None
    contato.setdefault("respondeu_em", None)

    contato["fechado_em"] = (contato.get("fechado_em") or dia.isoformat()) if status == "fechou" else None

    if status in STATUS_ENCERRADOS:
        contato["proximo_contato"] = None
    elif anterior != status and not contato["proximo_contato"] and status in DIAS_PARA_RETORNO:
        contato["proximo_contato"] = (dia + timedelta(days=DIAS_PARA_RETORNO[status])).isoformat()

    if anterior != status:
        historico = contato.setdefault("historico", [])
        historico.append({"em": agora(), "status": status})
        del historico[:-MAXIMO_DE_HISTORICO]
    contato["atualizado_em"] = agora()
    contato["versao"] = contato.get("versao", 0) + 1
    return contato


def listar():
    contatos = armazenamento.obter().ler_contatos()
    return sorted(contatos, key=lambda c: c["atualizado_em"], reverse=True)


def criar(dados):
    loja = armazenamento.obter()
    contatos = loja.ler_contatos()
    if len(contatos) >= MAXIMO_DE_CONTATOS:
        raise ErroContato(409, f"limite de {MAXIMO_DE_CONTATOS} contatos atingido.")
    if not dados.mesmo_repetido:
        repetido = procurar_repetido(contatos, dados)
        if repetido:
            raise ErroContato(
                409,
                f"você já registrou essa pessoa: {repetido['nome']} ({STATUS[repetido['status']]}).",
                repetido=repetido["id"],
            )
    contato = _aplicar({"id": secrets.token_hex(8), "criado_em": agora()}, dados)
    loja.salvar_contato(contato)
    return contato


def editar(identificador, dados):
    loja = armazenamento.obter()
    contato = loja.ler_contato(identificador)
    if not contato:
        raise ErroContato(404, "esse contato não existe mais.")
    if contato["versao"] != dados.versao:
        raise ErroContato(409, "esse contato foi alterado em outro aparelho. Atualizei a lista: abra de novo.", desatualizado=True)
    _aplicar(contato, dados)
    loja.salvar_contato(contato)
    return contato


def apagar(identificador):
    armazenamento.obter().apagar_contato(identificador)


# ---------- Planilha ----------

def _celula(valor):
    """Texto que começa com = + - @ viraria fórmula no Excel: ganha um apóstrofo."""
    texto = str(valor or "")
    return f"'{texto}" if texto[:1] in ("=", "+", "-", "@", "\t", "\r") else texto


def _dinheiro(valor):
    return f"{valor:.2f}".replace(".", ",")


def planilha(contatos):
    """CSV que o Excel em português abre certo (ponto e vírgula + acentos)."""
    saida = io.StringIO()
    escritor = csv.writer(saida, delimiter=";", lineterminator="\r\n")
    escritor.writerow([
        "Nome", "Telefone", "Instagram", "Nicho", "Cidade", "Canal", "Situação", "Abordado em",
        "Respondeu em", "Próximo contato", "Fechado em", "Valor fechado", "Recebido", "A receber",
        "Mensagem enviada", "Anotações",
    ])
    for c in contatos:
        recebido = sum(p["valor"] for p in c["pagamentos"])
        escritor.writerow([
            *map(_celula, (c["nome"], c["telefone"], c["instagram"], c["nicho"], c["cidade"], c["canal"])),
            STATUS[c["status"]], c["abordado_em"] or "", c["respondeu_em"] or "", c["proximo_contato"] or "",
            c["fechado_em"] or "", _dinheiro(c["valor_fechado"]), _dinheiro(recebido),
            _dinheiro(max(0, c["valor_fechado"] - recebido)), _celula(c["mensagem"]), _celula(c["anotacoes"]),
        ])
    return "\ufeff" + saida.getvalue()
