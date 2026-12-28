from django.conf import settings
from django.db import models


class Backup(models.Model):
    """El respaldo completo de un usuario de la app, tal como lo exporta.

    Se guarda como JSON y no como archivo: así se puede consultar el tamaño,
    se respalda con la base y no hay que lidiar con rutas ni permisos.
    """

    user = models.OneToOneField(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name='backup',
    )
    data = models.JSONField(default=dict)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        verbose_name = 'respaldo'
        verbose_name_plural = 'respaldos'

    def __str__(self):
        return f'{self.user} · {self.updated_at:%Y-%m-%d %H:%M}'
