import json

from django.contrib import admin

from .models import Backup


@admin.register(Backup)
class BackupAdmin(admin.ModelAdmin):
    """Ver los respaldos sin poder romperlos desde el admin.

    El contenido lo reemplaza la app en cada subida; acá solo se mira.
    """

    list_display = ('user', 'updated_at', 'tamano')
    list_select_related = ('user',)
    readonly_fields = ('user', 'data', 'updated_at', 'tamano')
    search_fields = ('user__username', 'user__email')

    fields = ('user', 'updated_at', 'tamano', 'data')

    @admin.display(description='Tamaño')
    def tamano(self, obj):
        return f"{len(json.dumps(obj.data)) / 1024:.1f} KB"

    def has_add_permission(self, request):
        return False

    def has_change_permission(self, request, obj=None):
        return False

    def has_delete_permission(self, request, obj=None):
        return False
